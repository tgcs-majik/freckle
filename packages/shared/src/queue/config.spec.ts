import { randomUUID } from 'node:crypto'
import type Bull from 'bull'
import { Redis } from 'ioredis'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { getActiveQueues, initializeQueue } from './index.js'

const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379'

// Keys of their own, so that nothing else in this Redis is touched
const prefix = `test-${randomUUID()}`
const queues: Bull.Queue[] = []
const newQueue = async <T>(queueName = randomUUID()) => {
  const options = { prefix }
  const queue = await initializeQueue<T>({ queueName, redisUrl, options })
  queues.push(queue as Bull.Queue)
  return queue
}

/** The connections for commands, for events and for waiting on the next job */
const connectionsOf = (queue: Bull.Queue) => {
  const { client, eclient, bclient } = queue as unknown as Record<string, Redis>
  return { client, eclient, bclient }
}

afterAll(async () => {
  const redis = new Redis(redisUrl)
  const keys = await redis.keys(`${prefix}:*`)
  if (keys.length) await redis.del(...keys)
  await redis.quit()

  // Closing a queue leaves its connections open, because other queues may use them
  const connections = queues.flatMap((queue) => Object.values(connectionsOf(queue)))
  await Promise.all(queues.map((queue) => queue.close()))
  new Set(connections).forEach((connection) => connection.disconnect())
})

describe('initializeQueue', () => {
  it('makes a queue that hands its jobs to a worker', async () => {
    const queue = await newQueue<{ n: number }>()
    expect(queue.toKey('')).toBe(`${prefix}:${queue.name}:`)
    const done = new Promise((resolve) =>
      queue.on('completed', (_job, r) => resolve(r))
    )
    void queue.process(async (job) => job.data.n * 2)

    await queue.add({ n: 21 })
    expect(await done).toBe(42)
  })

  it('shares the connections for commands and events between queues', async () => {
    const first = connectionsOf(await newQueue())
    const second = connectionsOf(await newQueue())
    expect(second.client).toBe(first.client)
    expect(second.eclient).toBe(first.eclient)
    expect(first.eclient).not.toBe(first.client)
    // Waiting for a job blocks a connection, so nobody can share that one
    expect(second.bclient).not.toBe(first.bclient)
  })

  it('lists a queue until it is closed', async () => {
    const queueName = randomUUID()
    const queue = await newQueue(queueName)
    expect(getActiveQueues()[queueName]).toBe(queue)

    // Changing the list does not change the queues
    delete getActiveQueues()[queueName]
    expect(getActiveQueues()).toHaveProperty(queueName)

    await queue.close()
    await vi.waitFor(() => expect(getActiveQueues()).not.toHaveProperty(queueName))

    // The other queues go on
    expect((await newQueue()).client.status).toBe('ready')
  })

  it('fails if Redis cannot be reached', async () => {
    const queue = initializeQueue({
      queueName: randomUUID(),
      redisUrl: 'redis://127.0.0.1:1',
      options: { redis: { retryStrategy: () => null } }
    })
    await expect(queue).rejects.toThrow()
  })
})
