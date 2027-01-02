import { Page, Browser, type ConsoleMessage } from 'puppeteer'
import type { Logger } from 'pino'

import type {
  JobPayload,
  PreviewPageResult,
  PreviewResultPayload
} from '@speckle/shared/workers/previews'
import { AppState } from '@speckle/shared/workers'
import { ensureError, TIME_MS } from '@speckle/shared'

type JobArgs = {
  job: JobPayload
  port: number
  timeout: number
  logger: Logger
  browser: Browser
  getAppState: () => AppState
}

const serializeConsoleMessage = (msg: ConsoleMessage): Record<string, unknown> => {
  return {
    type: msg.type(),
    text: msg.text(),
    args: msg.args(),
    stackTrace: msg.stackTrace(),
    location: msg.location()
  }
}

export const jobProcessor = async ({
  logger,
  browser,
  job,
  port,
  timeout,
  getAppState
}: JobArgs): Promise<PreviewResultPayload> => {
  const elapsed = (() => {
    const start = new Date().getTime()
    return () => (new Date().getTime() - start) / TIME_MS.second
  })()

  logger.info('Picked up job {jobId} for {serverUrl}')

  const jobMessage =
    'Processed job {jobId} with result {status}. It took {elapsed} seconds.'
  let page: Page | undefined = undefined
  let loadStart: number | undefined = undefined
  let loadEnd: number | undefined = undefined
  /** How long each step took that was started, also when it failed */
  const durations = () => ({
    loadDurationSeconds:
      loadStart === undefined ? undefined : (loadEnd ?? elapsed()) - loadStart,
    renderDurationSeconds: loadEnd === undefined ? undefined : elapsed() - loadEnd
  })
  try {
    const opened = (page = await browser.newPage())
    logConsole(opened, logger)

    // Only this event tells that a page crashed: what runs in the page then never ends
    const crash = new Promise<never>((_, reject) => opened.on('error', reject))
    const inPage = <T>(script: string) =>
      Promise.race([opened.evaluate(script) as Promise<T>, crash])

    await Promise.race([opened.goto(`http://127.0.0.1:${port}/index.html`), crash])
    opened.setDefaultTimeout(timeout)

    loadStart = elapsed()
    await inPage(`window.load(${JSON.stringify(job)})`)
    loadEnd = elapsed()
    const result = await inPage<PreviewPageResult>('window.takeScreenshot()')

    logger.info({ status: 'success', elapsed: elapsed() }, jobMessage)
    return {
      jobId: job.jobId,
      status: 'success',
      result: { ...result, ...durations() }
    }
  } catch (e) {
    const err = ensureError(e, 'Unknown error in preview generation')
    // when the service shuts down, that is likely why the job failed
    const level = getAppState() === AppState.SHUTTINGDOWN ? 'warn' : 'error'
    logger[level]({ err, elapsed: elapsed(), status: 'error' }, jobMessage)

    return {
      jobId: job.jobId,
      status: 'error',
      reason: err.message,
      result: { durationSeconds: elapsed(), ...durations() }
    }
  } finally {
    await page?.close()
  }
}

const logConsole = (page: Page, logger: Logger) =>
  page.on('console', (msg) => {
    switch (msg.type()) {
      case 'error':
        logger.warn({ err: serializeConsoleMessage(msg) }, 'Page error')
        break
      case 'warn':
        logger.info({ err: serializeConsoleMessage(msg) }, msg.text())
        break
      default:
        logger.debug({ msg: serializeConsoleMessage(msg) }, msg.text())
        break
    }
  })
