import { describe, expect, it, vi } from 'vitest'
import type { Browser } from 'puppeteer'
import { launchBrowser } from '@/browser.js'
import { startService } from './service.js'

vi.mock('@/browser.js', () => ({ launchBrowser: vi.fn() }))

// In a file of its own, because a process can hold only one service
describe('The end of the service, right after a job', () => {
  it('waits for a browser that is being closed already', async () => {
    let closed = false
    const close = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      closed = true
    })
    const newPage = () => Promise.reject(new Error('no memory'))
    vi.mocked(launchBrowser).mockResolvedValueOnce({
      newPage,
      close
    } as unknown as Browser)
    const service = await startService()
    await service.send('')
    await vi.waitFor(() => expect(close).toHaveBeenCalled(), 10_000)

    await service.stop()

    expect(closed).toBe(true)
  })
})
