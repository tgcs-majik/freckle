import type { ErrorEventCallback, Job, JobId, Queue } from 'bull'
import { initializeQueue } from '@speckle/shared/queue'
import type { JobPayload, PreviewResultPayload } from '@speckle/shared/workers/previews'
import {
  DelayBetweenPreviewRetriesMinutes,
  NumberOfPreviewRetries
} from '@/modules/previews/domain/consts'
import { ensureError, TIME, TIME_MS } from '@speckle/shared'
import { getPreviewServiceTimeoutMilliseconds } from '@/modules/shared/helpers/envHelper'

type RequestHandler = (job: Job<JobPayload>, reason?: string) => Promise<void> | void

const defaultJobOptions = {
  attempts: NumberOfPreviewRetries,
  timeout:
    NumberOfPreviewRetries *
    (getPreviewServiceTimeoutMilliseconds() +
      DelayBetweenPreviewRetriesMinutes * TIME_MS.minute),
  backoff: {
    type: 'fixed',
    delay: DelayBetweenPreviewRetriesMinutes * TIME_MS.minute
  },
  removeOnComplete: {
    // retain completed jobs for 1 day or until it is the 100th completed job being retained, whichever comes first
    age: 1 * TIME.day,
    count: 100
  },
  removeOnFail: {
    // retain completed jobs for 1 week or until it is the 1_000th failed job being retained, whichever comes first
    age: 1 * TIME.week,
    count: 1_000
  }
}

/**
 * The jobs run in the preview service. Only the events with "global:" tell about jobs of
 * other processes, and they only have the ID of the job
 */
const addRequestQueueListeners = (params: {
  requestQueue: Queue<JobPayload>
  responseQueueName: string
  requestErrorHandler: ErrorEventCallback
  requestFailedHandler: RequestHandler
  requestActiveHandler: RequestHandler
}) => {
  const {
    requestQueue,
    responseQueueName,
    requestErrorHandler,
    requestFailedHandler,
    requestActiveHandler
  } = params

  const withJob =
    (handler: RequestHandler) =>
    async (...[id, reason]: [id: JobId, reason?: string]) => {
      try {
        const job = await requestQueue.getJob(id)
        // Servers can share the queue, but each has its own queue for the responses
        if (job?.data.responseQueue === responseQueueName) await handler(job, reason)
      } catch (e) {
        requestErrorHandler(ensureError(e))
      }
    }

  // The error event is triggered when an error in the Redis backend is thrown.
  requestQueue.on('error', requestErrorHandler)
  // The failed event is triggered when a job failed and will not be tried again
  requestQueue.on('global:failed', withJob(requestFailedHandler))
  requestQueue.on('global:active', withJob(requestActiveHandler))
}

export const createRequestAndResponseQueues = async (params: {
  redisUrl: string
  requestQueueName: string
  responseQueueName: string
  requestErrorHandler: ErrorEventCallback
  requestFailedHandler: RequestHandler
  requestActiveHandler: RequestHandler
}): Promise<{
  requestQueue: Queue<JobPayload>
  responseQueue: Queue<PreviewResultPayload>
}> => {
  const {
    redisUrl,
    requestQueueName,
    responseQueueName,
    requestErrorHandler,
    requestActiveHandler,
    requestFailedHandler
  } = params

  const previewRequestQueue = await initializeQueue<JobPayload>({
    queueName: requestQueueName,
    redisUrl,
    options: {
      defaultJobOptions
    }
  })

  addRequestQueueListeners({
    requestQueue: previewRequestQueue,
    responseQueueName,
    requestErrorHandler,
    requestFailedHandler,
    requestActiveHandler
  })

  const previewResponseQueue = await initializeQueue<PreviewResultPayload>({
    queueName: responseQueueName,
    redisUrl
  })

  return { requestQueue: previewRequestQueue, responseQueue: previewResponseQueue }
}
