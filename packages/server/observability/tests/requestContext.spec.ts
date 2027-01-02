import type { Logger } from '@/observability/logging'
import {
  enterNewRequestContext,
  getRequestContext,
  getRequestLogger,
  loggerWithMaybeContext
} from '@/observability/utils/requestContext'
import { outsideOfRequests } from '@/test/helpers'
import { expect } from 'chai'

describe('What is known about a request while it is handled @observability', () => {
  const makeLogger = (bindings: object = {}) =>
    ({ bindings, child: makeLogger } as unknown as Logger)
  const logger = makeLogger()
  const dbMetrics = { totalCount: 0, totalDuration: 0 }

  it('is nothing outside of requests and tasks', () => {
    outsideOfRequests(() => {
      expect(getRequestContext()).to.be.undefined
      expect(getRequestLogger()).to.be.undefined
      expect(loggerWithMaybeContext({ logger })).to.equal(logger)
    })
  })

  it('is its id and its logger', async () => {
    await outsideOfRequests(async () => {
      enterNewRequestContext({ reqId: 'request', logger })
      await Promise.resolve()

      expect(getRequestLogger()).to.equal(logger)
      expect(loggerWithMaybeContext({ logger })).to.deep.include({
        bindings: { req: { id: 'request' }, dbMetrics }
      })
    })
    outsideOfRequests(() => expect(getRequestContext()).to.be.undefined)
  })

  it('has no id if the request has none', () => {
    outsideOfRequests(() => {
      enterNewRequestContext({ reqId: '', logger })

      expect(loggerWithMaybeContext({ logger })).to.deep.include({
        bindings: { req: undefined, dbMetrics }
      })
    })
  })

  it('is the id and the name of a task', () => {
    outsideOfRequests(() => {
      enterNewRequestContext({ taskId: 'task', taskName: 'Cleaning', logger })

      expect(loggerWithMaybeContext({ logger })).to.deep.include({
        bindings: { taskId: 'task', taskName: 'Cleaning', dbMetrics }
      })
    })
  })
})
