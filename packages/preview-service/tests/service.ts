import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import type Bull from 'bull'
import supertest from 'supertest'
import { expect, vi } from 'vitest'
import { initializeQueue } from '@speckle/shared/queue'
import type { JobPayload, PreviewResultPayload } from '@speckle/shared/workers/previews'
import { PORT, REDIS_URL } from '@/config.js'
import { page } from './page.js'

/**
 * Starts the whole service, as the container does, in a folder with the page of the tests. Sends it
 * jobs like the server does.
 */
export const startService = async ({
  beforeStart = () => {}
}: { beforeStart?: () => unknown } = {}) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'preview-service-'))
  mkdirSync(path.join(folder, 'public'))
  writeFileSync(path.join(folder, 'public/index.html'), page)
  const startFolder = process.cwd()
  process.chdir(folder)

  const responseQueue = `preview-results-${randomUUID()}`
  const [jobs, results] = await Promise.all([
    initializeQueue<JobPayload>({
      queueName: 'preview-service-jobs',
      redisUrl: REDIS_URL
    }),
    initializeQueue<PreviewResultPayload>({
      queueName: responseQueue,
      redisUrl: REDIS_URL
    })
  ])
  // what an earlier run left behind. Database 0 may have the jobs of a server in it
  expect(new URL(REDIS_URL).pathname, 'The tests need their own database').toMatch(
    /^\/[1-9]/
  )
  await jobs.obliterate({ force: true })

  // the service ends its process after a shutdown, which is the process of the tests here
  const exit = vi.spyOn(process, 'exit').mockReturnValue(undefined as never)
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)

  beforeStart()
  await import('@/main.js')

  return {
    exit,
    kill,
    redis: jobs.client,
    request: supertest(`http://127.0.0.1:${PORT}`),
    /** Sends a job with a script for the page to run instead of loading an object */
    send: (script: string, options?: Bull.JobOptions): Promise<Bull.Job<JobPayload>> =>
      jobs.add(
        {
          jobId: `project.${randomUUID()}`,
          url: 'http://127.0.0.1/',
          token: script,
          responseQueue
        },
        options
      ),
    resultOf: (job: Bull.Job<JobPayload>) =>
      vi.waitFor(
        async () => {
          const answers = await results.getWaiting()
          const answer = answers.find(({ data }) => data.jobId === job.data.jobId)
          if (!answer) throw new Error('There is no result yet')
          return answer.data
        },
        { timeout: 20_000, interval: 50 }
      ),
    /** Ends the service as its container does */
    stop: async () => {
      process.emit('SIGTERM', 'SIGTERM')
      await vi.waitFor(
        () => expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTERM'),
        10_000
      )
      await results.obliterate({ force: true })
      process.chdir(startFolder)
      rmSync(folder, { recursive: true })
      vi.restoreAllMocks()
    }
  }
}
