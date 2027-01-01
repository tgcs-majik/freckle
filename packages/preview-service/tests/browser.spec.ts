import { afterEach, describe, expect, it } from 'vitest'
import type { Browser } from 'puppeteer'
import { launchBrowser } from '@/browser.js'

describe.sequential('launchBrowser', () => {
  let browser: Browser

  afterEach(() => browser.close())

  it('can draw in 3D without a GPU', async () => {
    browser = await launchBrowser({ gpuEnabled: false })
    const page = await browser.newPage()

    const has3D = await page.evaluate(
      () => !!document.createElement('canvas').getContext('webgl2')
    )

    expect(has3D).toBe(true)
  })

  it('asks for the GPU when there is one', async () => {
    browser = await launchBrowser({ gpuEnabled: true })

    expect(browser.process()?.spawnargs).toContain('--use-angle=gl-egl')
  })
})
