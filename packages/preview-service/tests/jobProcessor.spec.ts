import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Browser } from 'puppeteer'
import pino from 'pino'
import { AppState } from '@speckle/shared/workers'
import { launchBrowser } from '@/browser.js'
import { jobProcessor } from '@/jobProcessor.js'
import { servePage } from './page.js'

type LogLine = { level: string; msg: string; [key: string]: unknown }

describe.sequential('jobProcessor', () => {
  let browser: Browser
  let page: Awaited<ReturnType<typeof servePage>>
  let logs: LogLine[]

  beforeAll(async () => {
    page = await servePage()
    browser = await launchBrowser()
  })

  afterAll(async () => {
    await browser.close()
    await page.close()
  })

  beforeEach(() => {
    logs = []
  })

  const logger = pino(
    { level: 'debug', formatters: { level: (level) => ({ level }) } },
    { write: (line: string) => logs.push(JSON.parse(line) as LogLine) }
  )

  /** Lets the page run a script instead of loading an object */
  const run = (
    script: string,
    options: Partial<Parameters<typeof jobProcessor>[0]> = {}
  ) =>
    jobProcessor({
      logger,
      browser,
      job: {
        jobId: 'project.object',
        url: 'http://x/',
        token: script,
        responseQueue: 'q'
      },
      port: page.port,
      timeout: 30_000,
      getAppState: () => AppState.RUNNING,
      ...options
    })

  const logged = (msg: string) => logs.find((line) => line.msg === msg)

  it('gives back the pictures of the page', async () => {
    const result = await run('')

    expect(result).toEqual({
      jobId: 'project.object',
      status: 'success',
      result: {
        durationSeconds: 1,
        screenshots: { 0: 'picture' },
        loadDurationSeconds: expect.any(Number) as number,
        renderDurationSeconds: expect.any(Number) as number
      }
    })
  })

  it('hands the job to the page', async () => {
    const result = await run(
      'window.draw = () => ({ durationSeconds: 1, screenshots: { 0: job.url + job.jobId } })'
    )

    expect(result.result).toMatchObject({
      screenshots: { 0: 'http://x/project.object' }
    })
  })

  it('closes the page after the job', async () => {
    const before = (await browser.pages()).length

    await run('')

    expect(await browser.pages()).toHaveLength(before)
  })

  it('tells why an object did not load', async () => {
    const result = await run('throw new Error("no such object")')

    expect(result).toEqual({
      jobId: 'project.object',
      status: 'error',
      reason: 'no such object',
      result: {
        durationSeconds: expect.any(Number) as number,
        loadDurationSeconds: expect.any(Number) as number
      }
    })
  })

  it('tells why the pictures were not taken', async () => {
    const result = await run('window.draw = () => { throw new Error("no 3D") }')

    expect(result).toMatchObject({
      status: 'error',
      reason: 'no 3D',
      result: {
        durationSeconds: expect.any(Number) as number,
        loadDurationSeconds: expect.any(Number) as number,
        renderDurationSeconds: expect.any(Number) as number
      }
    })
  })

  it.each([
    ['loading', 'throw "text"'],
    ['drawing', 'window.draw = () => { throw "text" }']
  ])(
    'has a reason when %s fails with something else than an error',
    async (_, script) => {
      const result = await run(script)

      expect(result).toMatchObject({
        status: 'error',
        reason: 'Unknown error in preview generation. Cause: "text"'
      })
    }
  )

  it.each([
    ['debug', 'debug'],
    ['log', 'debug'],
    ['warn', 'info']
  ])('logs what the page writes with console.%s as %s', async (method, level) => {
    await run(`console.${method}("from the page")`)

    expect(logs.filter(({ msg }) => msg === 'from the page')).toEqual([
      expect.objectContaining({ level })
    ])
    expect(logged('Page error')).toBeUndefined()
  })

  it('logs the errors of the page as warnings', async () => {
    await run('console.error("from the page")')

    expect(logged('Page error')).toMatchObject({
      level: 'warn',
      err: { type: 'error', text: 'from the page' }
    })
  })

  it('reports a page that crashes', async () => {
    const crash = async () => {
      const target = await browser.waitForTarget((t) => t.url().includes('index.html'))
      const session = await target.createCDPSession()
      await session.send('Page.crash').catch(() => {})
    }

    const [result] = await Promise.all([run('return new Promise(() => {})'), crash()])

    expect(result).toMatchObject({
      status: 'error',
      reason: expect.stringContaining('Page crashed') as string
    })
  })

  it.each([
    [AppState.RUNNING, 'error'],
    [AppState.SHUTTINGDOWN, 'warn']
  ])('logs a job that fails while the service is %s as %s', async (state, level) => {
    await run('throw new Error("no such object")', { getAppState: () => state })

    expect(logs.at(-1)).toMatchObject({
      level,
      status: 'error',
      err: { message: 'no such object' }
    })
  })

  it('reports a browser that opens no page', async () => {
    const newPage = vi.fn().mockRejectedValue(new Error('no memory'))

    const result = await run('', { browser: { newPage } as unknown as Browser })

    expect(result).toEqual({
      jobId: 'project.object',
      status: 'error',
      reason: 'no memory',
      result: { durationSeconds: expect.any(Number) as number }
    })
  })
})
