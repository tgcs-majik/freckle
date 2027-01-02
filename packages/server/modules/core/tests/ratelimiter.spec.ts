/* istanbul ignore file */
import { TIME } from '@speckle/shared'
import type {
  RateLimitBreached,
  RateLimits,
  RateLimiterMapping,
  RateLimitAction
} from '@/modules/core/utils/ratelimiter'
import {
  getRateLimitResult,
  isRateLimitBreached,
  getActionForPath,
  createConsumer,
  allActions,
  throwIfRateLimitedFactory
} from '@/modules/core/utils/ratelimiter'
import { expect } from 'chai'
import httpMocks from 'node-mocks-http'
import { RateLimiterMemory } from 'rate-limiter-flexible'
import {
  addRateLimitHeadersToResponseFactory,
  createRateLimiterMiddleware
} from '@/modules/core/rest/ratelimiter'
import { RateLimitError } from '@/modules/core/errors/ratelimit'
import { expectToThrow } from '@/test/assertionHelper'

type RateLimiterOptions = {
  [key in RateLimitAction]: RateLimits
}

const initializeInMemoryRateLimiters = (
  options: RateLimiterOptions
): RateLimiterMapping => {
  const mapping = Object.fromEntries(
    allActions.map((action) => {
      const limits = options[action]
      const limiter = new RateLimiterMemory({
        keyPrefix: action,
        points: limits.limitCount,
        duration: limits.duration
      })

      return [action, createConsumer(action, limiter)]
    })
  )
  return mapping as RateLimiterMapping
}

const createTestRateLimiterFailingMappings = () => {
  const mapping = Object.fromEntries(
    allActions.map((action) => {
      return [action, { limitCount: 0, duration: 1 * TIME.week }]
    })
  )
  const rateLimiterOptions = mapping as RateLimiterOptions
  return initializeInMemoryRateLimiters(rateLimiterOptions)
}

const PASSING_RATE_LIMIT_COUNT = 10_000
const createTestRateLimiterPassingMappings = () => {
  const mapping = Object.fromEntries(
    allActions.map((action) => {
      return [action, { limitCount: PASSING_RATE_LIMIT_COUNT, duration: 1 * TIME.week }]
    })
  )
  const rateLimiterOptions = mapping as RateLimiterOptions
  return initializeInMemoryRateLimiters(rateLimiterOptions)
}

const generateRandomIP = () => {
  return `${Math.floor(Math.random() * 255) + 1}.${Math.floor(
    Math.random() * 255
  )}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`
}

describe('Rate Limiting', () => {
  describe('isRateLimitBreached', () => {
    it('should rate limit known actions', async () => {
      const rateLimiterMapping = createTestRateLimiterFailingMappings()
      const result = await getRateLimitResult(
        'STREAM_CREATE',
        generateRandomIP(),
        rateLimiterMapping
      )

      expect(isRateLimitBreached(result)).to.be.true
      expect(result.action).to.equal('STREAM_CREATE')
    })
  })

  describe('getActionForPath', () => {
    it('should rate limit unknown path as all request action', async () => {
      expect(getActionForPath('/graphql', 'POST')).to.equal('POST /graphql')
      expect(getActionForPath('/graphql', 'PATCH')).to.equal('ALL_REQUESTS')
      expect(getActionForPath('/foobar', 'GET')).to.equal('ALL_REQUESTS')
      expect(getActionForPath('/auth/local/login', 'POST')).to.equal(
        '/auth/local/login'
      )
      expect(getActionForPath('/auth/local/login', 'GET')).to.equal('/auth/local/login')
    })
  })

  describe('sendRateLimitResponse', () => {
    it('should set appropriate headers', async () => {
      const breached: RateLimitBreached = {
        isWithinLimits: false,
        action: 'POST /graphql',
        msBeforeNext: 4900
      }
      const response = httpMocks.createResponse()
      addRateLimitHeadersToResponseFactory(response)(breached)
      assertRateLimiterHeadersResponse(response)
    })
  })

  //FIXME the tests in this describe block cannot be run in parallel
  //      with other tests as it modifies process.env
  describe('rateLimiterMiddleware', () => {
    it('should set header with remaining points if not rate limited', async () => {
      const request = httpMocks.createRequest({
        path: '/graphql',
        method: 'POST'
      })
      const response = httpMocks.createResponse()
      let nextCalled = 0
      const next = () => {
        nextCalled++
      }

      const testMappings = createTestRateLimiterPassingMappings()

      const SUT = createRateLimiterMiddleware({
        rateLimiterEnabled: true,
        rateLimiterMapping: testMappings
      })

      await SUT(request, response, next)

      expect(nextCalled).to.equal(1)
      expect(response.getHeader('X-RateLimit-Remaining')).to.equal(
        PASSING_RATE_LIMIT_COUNT - 1
      )
    })

    it('should set relevant headers if rate limited', async () => {
      const request = httpMocks.createRequest({
        path: '/graphql',
        method: 'POST',
        ip: generateRandomIP()
      })

      let response = httpMocks.createResponse()
      let nextCalledWithErr = 0
      let nextCalledWithoutErr = 0
      const next = (err: unknown) => {
        if (err) {
          nextCalledWithErr++
        } else {
          nextCalledWithoutErr++
        }
        expect(err).to.not.be.undefined
        expect(err).to.have.property('rateLimitBreached')
      }

      const SUT = createRateLimiterMiddleware({
        rateLimiterEnabled: true,
        rateLimiterMapping: createTestRateLimiterFailingMappings()
      })
      response = httpMocks.createResponse()

      const e = await expectToThrow(async () => await SUT(request, response, next))
      expect(e).to.be.instanceOf(RateLimitError)

      // next should be called as it instead throws an error
      expect(nextCalledWithErr).to.equal(0)
      expect(nextCalledWithoutErr).to.equal(0)
      assertRateLimiterHeadersResponse(response)
    })
  })

  describe('what is counted', () => {
    /** Who sent the request, and how often it counts */
    const count = async (request: Parameters<typeof httpMocks.createRequest>[0]) => {
      const sources: string[] = []
      const mapping = Object.fromEntries(
        allActions.map((action) => [
          action,
          async (source: string) => {
            sources.push(source)
            return { isWithinLimits: true, remainingPoints: 1 }
          }
        ])
      ) as unknown as RateLimiterMapping
      const limit = createRateLimiterMiddleware({
        rateLimiterEnabled: true,
        rateLimiterMapping: mapping
      })
      await limit(
        httpMocks.createRequest(request),
        httpMocks.createResponse(),
        () => {}
      )
      return sources
    }
    const graphql = { url: '/graphql', method: 'POST' } as const

    it('is every query of a list', async () => {
      const body = [{ query: 'a' }, { query: 'b' }, { query: 'c' }]
      expect(await count({ ...graphql, body, ip: '1.1.1.1' })).to.deep.equal([
        '1.1.1.1',
        '1.1.1.1',
        '1.1.1.1'
      ])
      expect(await count({ url: '/', body, ip: '1.1.1.1' })).to.have.length(1)
    })

    it('belongs to a user, to a token, or to an address', async () => {
      const ip = '1.1.1.1'
      const headers = { authorization: 'Bearer 0123456789secret' }
      const context = { auth: true, userId: 'ann' }
      expect(await count({ ...graphql, ip, headers, context })).to.deep.equal(['ann'])
      expect(await count({ ...graphql, ip })).to.deep.equal([ip])
      expect(await count(graphql)).to.deep.equal(['unknown'])
    })

    it('tells tokens apart by all of their characters, and keeps none', async () => {
      const ofToken = async (token: string) => {
        const headers = { authorization: `Bearer ${token}` }
        const [source] = await count({ ...graphql, ip: '1.1.1.1', headers })
        return source
      }
      const source = await ofToken('0123456789secret')
      expect(source).to.match(/^[0-9a-f]{64}$/)
      expect(await ofToken('0123456789secret')).to.equal(source)
      expect(await ofToken('0123456789guess')).to.not.equal(source)
      expect(await ofToken('9876543210secret')).to.not.equal(source)
    })
  })

  describe('throwIfRateLimited', () => {
    it('returns null if rate limiter is not enabled', async () => {
      const throwIfRateLimited = throwIfRateLimitedFactory({
        rateLimiterEnabled: false
      })
      const result = await throwIfRateLimited({
        action: 'POST /graphql',
        source: 'some-source'
      })
      expect(result).to.be.null
    })
    it('returns rate limit success if rate limit is not breached', async () => {
      const throwIfRateLimited = throwIfRateLimitedFactory({
        rateLimiterEnabled: true,
        rateLimiterMapping: createTestRateLimiterPassingMappings()
      })
      const result = await throwIfRateLimited({
        action: 'POST /graphql',
        source: 'some-source'
      })
      expect(result).to.not.be.null
      expect(result?.remainingPoints).to.equal(PASSING_RATE_LIMIT_COUNT - 1)
    })
    it('throws RateLimitError if rate limit is breached', async () => {
      const throwIfRateLimited = throwIfRateLimitedFactory({
        rateLimiterEnabled: true,
        rateLimiterMapping: createTestRateLimiterFailingMappings()
      })
      let handlerCalled = 0
      let result: RateLimitBreached | null = null
      const e = await expectToThrow(
        async () =>
          await throwIfRateLimited({
            action: 'POST /graphql',
            handleRateLimitBreachPriorToThrowing: (rateLimitResult) => {
              handlerCalled++
              result = rateLimitResult
            },
            source: 'some-source'
          })
      )
      expect(e).to.be.instanceOf(
        RateLimitError,
        'Rate limit should have been breached and thrown a RateLimitError'
      )
      expect(handlerCalled).to.equal(1)
      expect(result).to.not.be.null
    })
  })
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const assertRateLimiterHeadersResponse = (response: any) => {
  expect(response.getHeader('X-RateLimit-Remaining')).to.be.undefined
  expect(response.getHeader('Retry-After')).to.be.greaterThanOrEqual(4)
  expect(response.getHeader('X-RateLimit-Reset')).to.not.be.undefined
  // expect(response.statusCode).to.equal(429) // response status code is added by the error handler, which is not part of this integration test
}
