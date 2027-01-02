import { expect } from 'chai'
import { responseHandlerFactory } from '@/modules/previews/services/responses'
import { buildConsumePreviewResult } from '@/modules/previews/resultListener'
import { StreamNotFoundError } from '@/modules/core/errors/stream'
import cryptoRandomString from 'crypto-random-string'
import { logger } from '@/observability/logging'

describe('object preview @previews', () => {
  describe('responseHandlerFactory creates a function, that', () => {
    beforeEach(() => {})
    it('gracefully handles a response for a non-existent (e.g. deleted in meantime) project', async () => {
      const handleResponse = responseHandlerFactory({
        observeMetrics: () => {},
        logger,
        consumePreviewResultBuilder: buildConsumePreviewResult
      })
      let doneCalled = false
      let doneErr: Error | null | undefined = null
      await expect(
        handleResponse(
          {
            data: {
              jobId: `${cryptoRandomString({ length: 10 })}.${cryptoRandomString({
                length: 10
              })}`,
              status: 'success',
              result: {
                durationSeconds: 0,
                loadDurationSeconds: 0,
                renderDurationSeconds: 0,
                screenshots: {
                  '0': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX///+/v7+jQ3Y5AAAADklEQVQI12P4AIX8EAgALgAD/aNpbtEAAAAASUVORK5CYII'
                }
              }
            },
            attemptsMade: 0
          },
          (err) => {
            doneCalled = true
            doneErr = err
          }
        )
      ).eventually.be.fulfilled
      expect(doneCalled).to.be.true
      expect(doneErr).to.be.undefined
    })

    const answer = {
      jobId: 'project.object',
      status: 'error',
      reason: 'The browser crashed',
      result: { durationSeconds: 1 }
    }
    /** Handles the answer, and returns what the queue is told */
    const handle = async (data: object, error?: Error) => {
      const told: unknown[] = []
      await responseHandlerFactory({
        observeMetrics: () => {},
        logger,
        consumePreviewResultBuilder: async () => async () => {
          if (error) throw error
        }
      })({ data, attemptsMade: 0 }, (err) => told.push(err))
      return told
    }

    it('tells the queue once how it went', async () => {
      expect(await handle(answer)).to.deep.equal([undefined])

      const error = new Error('The database is gone')
      expect(await handle(answer, error)).to.deep.equal([error])
    })

    it('refuses an answer that it does not understand', async () => {
      const told = await handle({ ...answer, status: 'perhaps' })
      expect(told).to.have.length(1)
      expect(told[0]).to.have.property('name', 'ZodError')
    })

    it('does not ask to try again if the project is gone', async () => {
      const gone = new StreamNotFoundError()
      expect(await handle(answer, gone)).to.deep.equal([undefined])
    })
  })
})
