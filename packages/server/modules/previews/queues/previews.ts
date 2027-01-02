import type {
  BuildUpdateObjectPreview,
  GetNumberOfJobsInRequestQueue,
  RequestObjectPreview
} from '@/modules/previews/domain/operations'
import type { Logger } from '@/observability/logging'
import type { Queue, Job } from 'bull'
import { PreviewStatus } from '@/modules/previews/domain/consts'
import type { JobPayload } from '@speckle/shared/workers/previews'
import { fromJobId } from '@speckle/shared/workers/previews'

export const requestObjectPreviewFactory =
  ({
    responseQueue,
    queue
  }: {
    responseQueue: string
    queue: Queue<JobPayload>
  }): RequestObjectPreview =>
  async ({ jobId, token, url }) => {
    const payload = { jobId, token, url, responseQueue }
    await queue.add(payload, { removeOnComplete: true, attempts: 3 })
  }

export const requestErrorHandlerFactory =
  (deps: { logger: Logger }) => (err: Error) => {
    deps.logger.error(
      { err },
      'Preview generation resulted in an error due to the Redis backend.'
    )
  }

export const requestActiveHandlerFactory =
  (deps: { logger: Logger }) => (job: Job<JobPayload>) => {
    const { jobId } = job.data
    deps.logger.info({ jobId }, 'Preview job {jobId} processing started.')
  }

export const requestFailedHandlerFactory =
  (deps: { logger: Logger; buildUpdateObjectPreview: BuildUpdateObjectPreview }) =>
  async (job: Job<JobPayload>, reason?: string) => {
    const { logger, buildUpdateObjectPreview } = deps
    const { jobId } = job.data
    logger.error({ reason, jobId }, 'Preview job {jobId} failed.')
    const { projectId, objectId } = fromJobId(jobId)
    const updateObjectPreview = await buildUpdateObjectPreview({ projectId })
    const updatedRecords = await updateObjectPreview({
      objectPreview: {
        streamId: projectId,
        objectId,
        previewStatus: PreviewStatus.ERROR
      },
      // This can be late, when there is a picture already
      expectedStatus: PreviewStatus.PENDING
    })
    if (updatedRecords.length < 1) {
      logger.warn(
        { projectId, objectId },
        'No object preview was updated for {projectId}.{objectId} after a failed preview job. This may indicate that the object preview does not exist or that the project does not exist, has moved regions, or that the preview is not pending any more.'
      )
    }
  }

export const getNumberOfJobsInQueueFactory =
  (deps: { queue: Queue<JobPayload> }): GetNumberOfJobsInRequestQueue =>
  async () => {
    const counts = await deps.queue.getJobCounts()
    return counts.waiting + counts.active + counts.delayed
  }
