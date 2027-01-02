import { EventEmitter } from 'node:events'
import type { Redis } from 'ioredis'
import { expect, it } from 'vitest'
import { isRedisReady } from './index.js'

const fakeClient = (status: string) =>
  Object.assign(new EventEmitter(), { status }) as unknown as Redis & EventEmitter

it('is ready at once if the client is', async () => {
  await expect(isRedisReady(fakeClient('ready'))).resolves.toBeUndefined()
})

it('waits for a client that is still connecting', async () => {
  const client = fakeClient('connecting')
  const ready = isRedisReady(client)
  client.emit('ready')
  await expect(ready).resolves.toBeUndefined()
  expect(client.eventNames()).toEqual([])
})

it('passes on the error of the client', async () => {
  const client = fakeClient('connecting')
  const ready = isRedisReady(client)
  client.emit('error', new Error('no connection'))
  await expect(ready).rejects.toThrow('no connection')
  expect(client.listenerCount('ready')).toBe(0)
})

it('makes an error of anything else that the client reports', async () => {
  const client = fakeClient('connecting')
  const ready = isRedisReady(client)
  client.emit('error', 'just a text')
  await expect(ready).rejects.toThrow(
    'Unknown error in Redis client. Cause: "just a text"'
  )
})

it('fails if the connection ends first', async () => {
  const client = fakeClient('connecting')
  const ready = isRedisReady(client)
  client.emit('end')
  await expect(ready).rejects.toThrow('Redis connection ended')
  expect(client.eventNames()).toEqual([])
})
