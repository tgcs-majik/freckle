import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getClientOperatingSystem,
  isBrave,
  isBraveOrSafari,
  isSafari,
  OperatingSystem
} from './os.js'

const userAgents = {
  chromeOnWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  safariOnMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  firefoxOnLinux:
    'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
  chromeOnAndroid:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  safariOnIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
}

const inBrowser = (navigator: unknown) => vi.stubGlobal('navigator', navigator)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('getClientOperatingSystem', () => {
  it.each([
    { platform: 'MacIntel', os: OperatingSystem.Mac },
    { platform: 'Win32', os: OperatingSystem.Windows },
    { platform: 'iPhone', os: OperatingSystem.iOS },
    { platform: 'iPad', os: OperatingSystem.iOS },
    { platform: 'iPod', os: OperatingSystem.iOS },
    { platform: 'Android', os: OperatingSystem.Android }
  ])('knows $os by the platform $platform', ({ platform, os }) => {
    inBrowser({ platform, userAgent: 'anything' })
    expect(getClientOperatingSystem()).toBe(os)
  })

  it('tells Android from Linux, which it gives as its platform', () => {
    inBrowser({ platform: 'Linux armv81', userAgent: userAgents.chromeOnAndroid })
    expect(getClientOperatingSystem()).toBe(OperatingSystem.Android)
  })

  it.each(['Linux x86_64', 'FreeBSD amd64', 'SunOS'])(
    'looks at the user agent as well if the platform is %s',
    (platform) => {
      inBrowser({ platform, userAgent: userAgents.firefoxOnLinux })
      expect(getClientOperatingSystem()).toBe(OperatingSystem.Linux)
    }
  )

  it.each([
    { userAgent: userAgents.chromeOnWindows, os: OperatingSystem.Windows },
    { userAgent: userAgents.safariOnMac, os: OperatingSystem.Mac },
    { userAgent: userAgents.firefoxOnLinux, os: OperatingSystem.Linux },
    { userAgent: userAgents.chromeOnAndroid, os: OperatingSystem.Android },
    { userAgent: userAgents.safariOnIphone, os: OperatingSystem.iOS },
    { userAgent: 'App/1.0 (iPad; iOS 26)', os: OperatingSystem.iOS },
    { userAgent: 'App/1.0 (iPod touch; iOS 15)', os: OperatingSystem.iOS },
    { userAgent: 'curl/8.5.0', os: OperatingSystem.Other }
  ])('knows $os by the user agent $userAgent', ({ userAgent, os }) => {
    inBrowser({ userAgent })
    expect(getClientOperatingSystem()).toBe(os)
    inBrowser({ platform: '', userAgent })
    expect(getClientOperatingSystem()).toBe(os)
  })

  it.each([undefined, {}])('does not know without a browser (%j)', (navigator) => {
    inBrowser(navigator)
    expect(getClientOperatingSystem()).toBe(OperatingSystem.Other)
  })
})

describe('isSafari', () => {
  it('tells Safari from browsers that only name it', () => {
    inBrowser({ userAgent: userAgents.safariOnMac })
    expect(isSafari()).toBe(true)
    inBrowser({ userAgent: userAgents.safariOnIphone })
    expect(isSafari()).toBe(true)
    inBrowser({ userAgent: userAgents.chromeOnWindows })
    expect(isSafari()).toBe(false)
  })

  it.each([undefined, {}])('is false without a browser (%j)', (navigator) => {
    inBrowser(navigator)
    expect(isSafari()).toBe(false)
  })
})

describe('isBrave', () => {
  it.each([
    { navigator: { brave: { isBrave: () => true } }, brave: true },
    { navigator: { brave: {} }, brave: false },
    { navigator: { brave: undefined }, brave: false },
    { navigator: {}, brave: false },
    { navigator: undefined, brave: false }
  ])('is $brave for $navigator', ({ navigator, brave }) => {
    inBrowser(navigator)
    expect(isBrave()).toBe(brave)
  })
})

it('isBraveOrSafari is true for either', () => {
  inBrowser({ userAgent: userAgents.safariOnMac })
  expect(isBraveOrSafari()).toBe(true)
  inBrowser({ userAgent: userAgents.chromeOnWindows, brave: { isBrave: true } })
  expect(isBraveOrSafari()).toBe(true)
  inBrowser({ userAgent: userAgents.chromeOnWindows })
  expect(isBraveOrSafari()).toBe(false)
})
