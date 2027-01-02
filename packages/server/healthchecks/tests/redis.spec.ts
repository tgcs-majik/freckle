import { expect } from 'chai'
import { isRedisAlive } from '@/healthchecks/redis'
import { getGenericRedis } from '@/modules/shared/redis/redis'
import Redis from 'ioredis'

describe('Healthchecks @healthchecks', () => {
  describe('Redis health check @redis', () => {
    describe('isRedisAlive', () => {
      it('should return true if the redis connection is alive', async () => {
        const client = getGenericRedis()
        const result = await isRedisAlive({ client })
        expect(result.isAlive).to.be.true
      })
      it('should return false if the redis connection is not alive', async () => {
        const result = await isRedisAlive({
          client: {
            status: 'ready',
            ping: () => {
              return 'I am b0rkened'
            }
          } as unknown as Redis
        })
        if (result.isAlive) {
          expect(result.isAlive).to.be.false
          throw new Error('Unexpected condition') // HACK to force correct typing
        }
        expect(result.err).to.be.an('error')
      })
      it('should return false if there is no connection', async () => {
        const client = new Redis({
          port: 1,
          lazyConnect: true,
          retryStrategy: () => null
        })
        client.connect().catch(() => {})
        const result = await isRedisAlive({ client })
        expect(result).to.have.property('isAlive', false)
        expect(result).to.have.property('err').that.is.an('error')
      })
    })
  })
})
