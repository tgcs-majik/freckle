import { describe, expect, it, vi } from 'vitest'
import { initializeQueue } from '@speckle/shared/queue'
import { logger } from '@/logging.js'
import { startService } from './service.js'

vi.mock('@speckle/shared/queue', async (original) => {
  const { initializeQueue } = await original<typeof import('@speckle/shared/queue')>()
  return { initializeQueue: vi.fn(initializeQueue) }
})

describe('The start of the service', () => {
  it('ends the process if there is no queue', async () => {
    const error = new Error('no Redis')
    const log = vi.spyOn(logger, 'error')
    const service = await startService({
      beforeStart: () => vi.mocked(initializeQueue).mockRejectedValueOnce(error)
    })

    await vi.waitFor(() => expect(service.exit).toHaveBeenCalledWith(1))

    expect(log).toHaveBeenCalledWith({ err: error }, 'Error creating job queue')
    await service.request.get('/readiness').expect(503)
    await service.stop()
  })
})
