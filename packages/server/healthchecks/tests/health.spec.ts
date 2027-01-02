import { LivenessError, ReadinessError } from '@/healthchecks/errors'
import { handleLivenessFactory, handleReadinessFactory } from '@/healthchecks/health'
import type { CheckResponse } from '@/healthchecks/types'
import { postgresMaxConnections } from '@/modules/shared/helpers/envHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'
import VError from 'verror'

const broken = (message: string): CheckResponse => ({
  isAlive: false,
  err: new Error(message)
})

describe('Health of the server @healthchecks', () => {
  const check = (
    state: {
      redis?: CheckResponse
      postgres?: Record<string, CheckResponse>
      free?: number
    } = {}
  ) => {
    const deps = {
      isRedisAlive: async () => state.redis ?? { isAlive: true as const },
      areAllPostgresAlive: async () =>
        state.postgres ?? { main: { isAlive: true as const } },
      getFreeConnectionsCalculators: () => ({
        main: { mean: () => ((state.free ?? 100) / 100) * postgresMaxConnections() }
      })
    }
    return { live: handleLivenessFactory(deps), ready: handleReadinessFactory(deps) }
  }

  it('is good if everything answers', async () => {
    const { live, ready } = check({ free: 10 })
    expect(await live()).to.deep.equal({
      details: {
        postgres: { main: { isAlive: true, percentageFreeConnections: '10' } },
        redis: true
      }
    })
    expect(await ready()).to.deep.equal({
      details: { postgres: { main: { percentageFreeConnections: '10' } }, redis: true }
    })
  })

  it('tells which database does not answer, and why', async () => {
    const error = await expectToThrow(
      check({
        postgres: { main: { isAlive: true }, other: broken('The database is gone') }
      }).live
    )
    expect(error).to.be.instanceOf(LivenessError)
    expect(error.message).to.include('Liveness health check failed. Postgres for other')
    expect(error.message).to.include('The database is gone')

    const causes: string[] = []
    VError.errorForEach(VError.cause(error)!, (e) => causes.push(e.message))
    expect(causes).to.deep.equal(['The database is gone'])
  })

  const both = [
    { name: 'live', title: 'Liveness', type: LivenessError },
    { name: 'ready', title: 'Readiness', type: ReadinessError }
  ] as const
  both.forEach(({ name, title, type }) => {
    it(`is not ${name} without Redis`, async () => {
      for (const [redis, cause] of [
        [broken('Redis is gone'), 'Redis is gone'],
        [{ isAlive: false, err: 'text' }, 'Unknown Redis error.']
      ] as const) {
        const error = await expectToThrow(check({ redis })[name])
        expect(error).to.be.instanceOf(type)
        expect(error.message).to.include(
          `${title} health check failed. Redis is not available.`
        )
        expect(error.message).to.include(cause)
      }
    })

    it(`is not ${name} if nearly all connections to a database are in use`, async () => {
      const error = await expectToThrow(check({ free: 9 })[name])
      expect(error).to.be.instanceOf(type)
      expect(error.message).to.include(
        `${title} health check failed. Insufficient free database connections`
      )
      expect(error.message).to.include('for regions main')
    })
  })
})
