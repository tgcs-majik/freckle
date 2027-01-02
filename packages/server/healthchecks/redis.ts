import type { RedisCheck } from '@/healthchecks/types'
import { isRedisReady } from '@speckle/shared/redis'

export const isRedisAlive: RedisCheck = async ({ client }) => {
  try {
    await isRedisReady(client)
    if ((await client.ping()) !== 'PONG') {
      throw new Error('Redis did not respond correctly.')
    }
    return { isAlive: true }
  } catch (err) {
    return { isAlive: false, err }
  }
}
