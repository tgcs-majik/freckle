import { describe, expect, it, vi } from 'vitest'
import type { Browser } from 'puppeteer'
import { launchBrowser } from '@/browser.js'
import { startService } from './service.js'

vi.mock('@/browser.js', async (original) => {
  const { launchBrowser } = await original<typeof import('@/browser.js')>()
  return { launchBrowser: vi.fn(launchBrowser) }
})

describe('The end of the service', () => {
  it('fails the job that is running and closes its browser', async () => {
    const service = await startService()
    const job = await service.send('return new Promise(() => {})')
    const failed = expect(job.finished()).rejects.toThrow(
      'Job cancelled due to preview-service shutdown'
    )
    const browser = await vi.waitFor(() => {
      expect(launchBrowser).toHaveResolved()
      return vi.mocked(launchBrowser).mock.results[0].value as Promise<Browser>
    }, 10_000)
    await vi.waitFor(async () => expect(await browser.pages()).toHaveLength(2), 10_000)

    await service.stop()

    await failed
    expect(browser.connected).toBe(false)
  })
})
