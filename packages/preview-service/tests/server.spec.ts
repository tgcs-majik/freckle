import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type MockInstance
} from 'vitest'
import type { Browser } from 'puppeteer'
import { launchBrowser } from '@/browser.js'
import { isRedisReady } from '@speckle/shared/redis'
import { PORT } from '@/config.js'
import { logger } from '@/logging.js'
import { startService } from './service.js'

// The real browser, except where a test lets it fail
vi.mock('@/browser.js', async (original) => {
  const { launchBrowser } = await original<typeof import('@/browser.js')>()
  return { launchBrowser: vi.fn(launchBrowser) }
})

vi.mock('@speckle/shared/redis', async (original) => {
  const { isRedisReady } = await original<typeof import('@speckle/shared/redis')>()
  return { isRedisReady: vi.fn(isRedisReady) }
})

describe.sequential('The service', () => {
  let service: Awaited<ReturnType<typeof startService>>
  let log: MockInstance<typeof logger.info>

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production') // in tests there are no metrics
    log = vi.spyOn(logger, 'info')
    service = await startService()
    await vi.waitFor(() => service.request.get('/readiness').expect(200), 10_000)
  })

  afterAll(async () => {
    await service.stop()
    vi.unstubAllEnvs()
  })

  it('serves the page that makes the pictures', async () => {
    const res = await service.request.get('/').expect(200)

    expect(res.text).toContain('window.takeScreenshot')
  })

  it('logs where it listens', () => {
    expect(log).toHaveBeenCalledWith(
      { port: PORT },
      expect.stringContaining('listening on {port}')
    )
  })

  it('is alive', async () => {
    await service.request.get('/liveness').expect(200)
  })

  it('is not ready without Redis', async () => {
    vi.mocked(isRedisReady).mockRejectedValueOnce(new Error('no Redis'))

    await service.request.get('/readiness').expect(503)
    await service.request.get('/readiness').expect(200)
  })

  it('tells its metrics', async () => {
    const res = await service.request.get('/metrics').expect(200)

    expect(res.text).toMatch(/process_cpu_seconds_total\{.*app="preview-service"/)
  })

  it('answers every job', async () => {
    const good = await service.send('')
    const bad = await service.send('throw new Error("no such object")')
    const next = await service.send('')

    expect(await service.resultOf(good)).toMatchObject({
      status: 'success',
      result: { screenshots: { 0: 'picture' } }
    })
    expect(await service.resultOf(bad)).toMatchObject({
      status: 'error',
      reason: 'no such object'
    })
    expect(await service.resultOf(next)).toMatchObject({ status: 'success' })
  })

  it.each([
    [new Error('no browser'), 'no browser'],
    ['text', 'Unknown error processing job. Cause: "text"']
  ])('fails a job when the browser does not start: %s', async (error, reason) => {
    vi.mocked(launchBrowser).mockRejectedValueOnce(error)

    const job = await service.send('')

    await expect(job.finished()).rejects.toThrow(reason)
    expect(await service.resultOf(await service.send(''))).toMatchObject({
      status: 'success'
    })
  })

  /** A browser that needs time to close, and then a next one that tells if the first was closed */
  const mockSlowBrowser = (page: object) => {
    let isClosed = false
    const close = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      isClosed = true
    }
    vi.mocked(launchBrowser)
      .mockClear()
      .mockResolvedValueOnce({ newPage: async () => page, close } as unknown as Browser)
      .mockImplementationOnce(() =>
        Promise.reject(new Error(isClosed ? 'It was closed' : 'It was still open'))
      )
  }

  const fakePage = {
    on: () => {},
    goto: async () => {},
    setDefaultTimeout: () => {},
    evaluate: async () => ({}),
    close: async () => {}
  }

  it('starts no job before the browser of a failed one is closed', async () => {
    mockSlowBrowser({
      ...fakePage,
      close: () => Promise.reject(new Error('The page does not close'))
    })

    const broken = await service.send('')
    const next = await service.send('')

    await expect(broken.finished()).rejects.toThrow('The page does not close')
    await expect(next.finished()).rejects.toThrow('It was closed')
  })

  it('starts no job before the browser of an earlier one is closed, when the one between them had no time left', async () => {
    mockSlowBrowser({ ...fakePage, evaluate: () => new Promise(() => {}) })

    const slow = await service.send('', { timeout: 200 })
    const between = await service.send('', { timeout: 200 })
    const next = await service.send('')

    await expect(slow.finished()).rejects.toThrow('timed out')
    await expect(between.finished()).rejects.toThrow('timed out')
    await expect(next.finished()).rejects.toThrow('It was closed')
    expect(launchBrowser).toHaveBeenCalledTimes(2)
  })

  it('fails a job whose browser does not close', async () => {
    const browser = {
      newPage: () => Promise.reject(new Error('no memory')),
      close: () => Promise.reject(new Error('The browser does not close'))
    }
    vi.mocked(launchBrowser).mockResolvedValueOnce(browser as unknown as Browser)

    await expect((await service.send('')).finished()).rejects.toThrow(
      'The browser does not close'
    )
    expect(await service.resultOf(await service.send(''))).toMatchObject({
      status: 'success'
    })
  })

  it('ends a job that takes longer than it may before it starts the next one', async () => {
    const slow = await service.send('return new Promise(() => {})', { timeout: 500 })
    const next = await service.send('')

    await expect(slow.finished()).rejects.toThrow('timed out')
    expect(await service.resultOf(next)).toMatchObject({ status: 'success' })
  })

  it('does not hold more with every job', async () => {
    const answer = async () => service.resultOf(await service.send(''))
    const listeners = () =>
      service.redis.eventNames().map((name) => service.redis.listenerCount(name))

    await answer()
    const before = listeners()
    await answer()

    expect(listeners()).toEqual(before)
  })
})
