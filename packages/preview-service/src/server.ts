import { JobPayload, PreviewResultPayload } from '@speckle/shared/workers/previews'
import { AppState } from '@speckle/shared/workers'
import type Bull from 'bull'
import { REDIS_URL, HOST, PORT, PREVIEW_TIMEOUT } from '@/config.js'

import { launchBrowser } from '@/browser.js'
import { jobProcessor } from '@/jobProcessor.js'
import { initializeQueue } from '@speckle/shared/queue'
import { Express } from 'express'
import { logger } from '@/logging.js'
import { Logger } from 'pino'
const JobQueueName = 'preview-service-jobs'
import { ensureError } from '@speckle/shared'
import { createTerminus } from '@godaddy/terminus'
import { isRedisReady } from '@speckle/shared/redis'
import { Server } from 'http'

let appState: AppState = AppState.STARTING

let jobQueue: Bull.Queue<JobPayload> | undefined = undefined

const resultsQueues = new Map<string, Bull.Queue<PreviewResultPayload>>()

type RunningJob = {
  logger: Logger
  abort: AbortController
  /** Settled when the browser of the job is closed */
  ended: Promise<void>
}

const runningJobs = new Set<RunningJob>()

export const buildServer = ({
  port,
  host,
  app
}: Partial<{ port: number; host: string }> & { app: Express }) =>
  app.listen(port || PORT, host || HOST, async () => {
    logger.info(
      { port: port || PORT },
      '📡 Started Preview Service server, listening on {port}'
    )
    appState = AppState.RUNNING

    try {
      jobQueue = await initializeQueue<JobPayload>({
        queueName: JobQueueName,
        redisUrl: REDIS_URL
      })
    } catch (e) {
      const err = ensureError(e, 'Unknown error creating job queue')
      logger.error({ err }, 'Error creating job queue')

      // the callback to server.listen has failed, so we need to exit the process and not just return
      await beforeShutdown() // handle the shutdown gracefully
      await onShutdown()
      return process.exit(1)
    }
    logger.debug(`Starting processing of "${JobQueueName}" message queue`)

    // this ends only when the queue is closed
    return jobQueue.process((payload) => {
      const jobLogger = logger.child({
        payloadId: payload.id,
        jobPriorAttemptsMade: payload.attemptsMade,
        jobId: payload.data.jobId,
        serverUrl: payload.data.url
      })
      return startJob(payload.data, jobLogger)
    })
  })

/** Every server has one queue for its results. A new one for each job would never be freed */
const getResultsQueue = async (queueName: string) => {
  const known = resultsQueues.get(queueName)
  if (known) return known

  const queue = await initializeQueue<PreviewResultPayload>({
    queueName,
    redisUrl: REDIS_URL
  })
  resultsQueues.set(queueName, queue)
  return queue
}

const cancelJobs = (reason: string) =>
  Promise.allSettled(
    [...runningJobs].map(({ logger, abort, ended }) => {
      logger.warn(reason)
      abort.abort(new Error(reason))
      return ended
    })
  )

/**
 * Answers one job, after every job before it has ended. The queue gives up on a job that takes too
 * long and sends the next one, but it cannot end the first
 */
const startJob = async (job: JobPayload, jobLogger: Logger) => {
  const earlierJobs = cancelJobs('Job cancelled because it took too long')
  const abort = new AbortController()
  const running: RunningJob = {
    logger: jobLogger,
    abort,
    ended: earlierJobs.then(() => processJob(job, jobLogger, abort.signal))
  }
  runningJobs.add(running)
  try {
    await running.ended
  } catch (e) {
    const err = ensureError(e, 'Unknown error processing job')
    // when the service shuts down, that is why the job failed
    const level = appState === AppState.SHUTTINGDOWN ? 'warn' : 'error'
    jobLogger[level]({ err }, 'Processing job {jobId} failed')
    throw err
  } finally {
    runningJobs.delete(running)
  }
}

const processJob = async (job: JobPayload, jobLogger: Logger, signal: AbortSignal) => {
  signal.throwIfAborted()
  const aborted = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason as Error))
  )

  const resultsQueue = await Promise.race([getResultsQueue(job.responseQueue), aborted])
  const browser = await launchBrowser()
  try {
    const result = await Promise.race([
      jobProcessor({
        logger: jobLogger,
        browser,
        job,
        port: PORT,
        timeout: PREVIEW_TIMEOUT,
        getAppState: () => appState
      }),
      aborted
    ])

    // with removeOnComplete, the job response potentially containing a large images,
    // is cleared from the response queue
    await Promise.race([resultsQueue.add(result, { removeOnComplete: true }), aborted])
  } finally {
    await browser.close()
  }
}

export const initServer = (server: Server) =>
  createTerminus(server, {
    healthChecks: {
      '/liveness': () => Promise.resolve('ok'),
      '/readiness': isReady
    },
    beforeShutdown,
    onShutdown,
    logger: (msg, err) => {
      if (err) {
        logger.error({ err }, msg)
        return
      }
      logger.info(msg)
    }
  })

const beforeShutdown = async () => {
  logger.info('🛑 Beginning shut down, pausing all jobs')
  appState = AppState.SHUTTINGDOWN
  // stop accepting new jobs and kill any running jobs
  if (jobQueue) {
    await jobQueue.pause(
      true, // just pausing this local worker of the queue
      true // do not wait for active jobs to finish
    )
  }

  // preview-service is responsible for closing the browser
  // to allow us to stop listening for new jobs and properly respond to any
  // current job before we kill the browser
  await cancelJobs('Job cancelled due to preview-service shutdown')
  // no need to close the job queue and redis client, when the process exits they will be closed automatically
}

const onShutdown = async () => {
  logger.info('👋 Completed shut down, now exiting')
}

const isReady = async (args: { state: { isShuttingDown: boolean } }) => {
  const { isShuttingDown } = args.state
  if (isShuttingDown) {
    return Promise.reject(new Error('Preview service is shutting down'))
  }

  if (!jobQueue) {
    return Promise.reject(new Error('Job queue is not initialized'))
  }

  try {
    await isRedisReady(jobQueue.client)
  } catch (e) {
    return Promise.reject(ensureError(e, 'Unknown error when checking Redis client'))
  }
  const isReady = await jobQueue.isReady()
  if (!isReady)
    return Promise.reject(
      new Error(
        'Preview service is not ready. Redis or Bull is not either reachable or ready.'
      )
    )

  return Promise.resolve('ok')
}
