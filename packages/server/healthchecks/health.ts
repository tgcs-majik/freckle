import { ensureErrorOrWrapAsCause } from '@/modules/shared/errors/ensureError'
import { mapValues, merge, pickBy } from 'lodash-es'
import VError from 'verror'
import type {
  FreeConnectionsCalculators,
  MultiDBCheck,
  ReadinessHandler,
  RedisCheck
} from '@/healthchecks/types'
import { LivenessError, ReadinessError } from '@/healthchecks/errors'
import { calculatePercentageFreeConnections } from '@/healthchecks/connectionPool'
import { getGenericRedis } from '@/modules/shared/redis/redis'

type ResourceChecks = {
  isRedisAlive: RedisCheck
  getFreeConnectionsCalculators: () => FreeConnectionsCalculators
}

/**
 * Throws unless Redis answers and each database has had enough free connections for a while
 */
const checkResources = async (
  deps: ResourceChecks,
  name: 'Liveness' | 'Readiness',
  HealthError: typeof LivenessError | typeof ReadinessError
) => {
  const redisCheck = await deps.isRedisAlive({ client: getGenericRedis() })
  if (!redisCheck.isAlive) {
    throw new HealthError(`${name} health check failed. Redis is not available.`, {
      cause: ensureErrorOrWrapAsCause(redisCheck.err, 'Unknown Redis error.')
    })
  }

  const percentageFreeConnections = calculatePercentageFreeConnections(deps)
  const exhaustedRegions = Object.keys(
    pickBy(percentageFreeConnections, (percentage) => percentage < 10)
  )
  if (exhaustedRegions.length) {
    throw new HealthError(
      `${name} health check failed. Insufficient free database connections for a sustained duration for regions ${exhaustedRegions.join(
        ', '
      )}.`
    )
  }

  return {
    postgres: mapValues(percentageFreeConnections, (percentage) => ({
      percentageFreeConnections: percentage.toFixed(0)
    })),
    redis: true
  }
}

export const handleLivenessFactory =
  (deps: ResourceChecks & { areAllPostgresAlive: MultiDBCheck }) => async () => {
    const postgres = await deps.areAllPostgresAlive()
    const causes = Object.entries(postgres).flatMap(([region, check]) =>
      check.isAlive
        ? []
        : [
            {
              region,
              error: ensureErrorOrWrapAsCause(check.err, 'Unknown Postgres error.')
            }
          ]
    )
    if (causes.length) {
      throw new LivenessError(
        `Liveness health check failed. Postgres for ${causes
          .map(({ region }) => region)
          .join(', ')} is not available.`,
        { cause: new VError.MultiError(causes.map(({ error }) => error)) }
      )
    }

    const details = await checkResources(deps, 'Liveness', LivenessError)
    return { details: merge({ postgres }, details) }
  }

export const handleReadinessFactory =
  (deps: ResourceChecks): ReadinessHandler =>
  async () => ({ details: await checkResources(deps, 'Readiness', ReadinessError) })
