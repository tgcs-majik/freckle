import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** The module chooses when it is loaded, so load it again for each browser */
const load = async (browser: { requestIdleCallback?: unknown; userAgent: string }) => {
  vi.resetModules()
  vi.stubGlobal('navigator', { userAgent: browser.userAgent })
  vi.stubGlobal('requestIdleCallback', browser.requestIdleCallback)
  vi.stubGlobal('cancelIdleCallback', cancelOfTheBrowser)
  return await import('./optimization.js')
}
const cancelOfTheBrowser = vi.fn()
const requestOfTheBrowser = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('uses what the browser has', async () => {
  const { requestIdleCallback, cancelIdleCallback } = await load({
    requestIdleCallback: requestOfTheBrowser,
    userAgent: 'Firefox'
  })
  expect(requestIdleCallback).toBe(requestOfTheBrowser)
  expect(cancelIdleCallback).toBe(cancelOfTheBrowser)
})

it.each([
  { why: 'the browser has none', requestIdleCallback: undefined, userAgent: 'Old' },
  { why: 'it is Safari', requestIdleCallback: requestOfTheBrowser, userAgent: 'Safari' }
])('calls back soon if $why', async (browser) => {
  const { requestIdleCallback } = await load(browser)
  const callback = vi.fn<IdleRequestCallback>()
  requestIdleCallback(callback)
  expect(callback).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)

  const [deadline] = callback.mock.calls[0]
  expect(deadline.didTimeout).toBe(false)
  expect(deadline.timeRemaining()).toBe(49)
  vi.advanceTimersByTime(100)
  expect(deadline.timeRemaining()).toBe(0)
  expect(callback).toHaveBeenCalledTimes(1)
  expect(requestOfTheBrowser).not.toHaveBeenCalled()
})

it('can be cancelled', async () => {
  const { requestIdleCallback, cancelIdleCallback } = await load({ userAgent: 'Old' })
  const callback = vi.fn()
  cancelIdleCallback(requestIdleCallback(callback))
  vi.advanceTimersByTime(100)
  expect(callback).not.toHaveBeenCalled()
})
