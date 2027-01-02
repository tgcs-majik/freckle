import { get } from '#lodash'
import type { Nullable } from './utilityTypes.js'

export enum OperatingSystem {
  Windows = 'win',
  Mac = 'mac',
  Linux = 'linux',
  Android = 'android',
  iOS = 'ios',
  Other = 'other'
}

function resolveOsFromPlatform(): Nullable<OperatingSystem> {
  if (!globalThis || !globalThis.navigator || !('platform' in globalThis.navigator)) {
    return null
  }

  const platform = (globalThis.navigator.platform || '').toLowerCase()
  if (platform.startsWith('mac')) return OperatingSystem.Mac
  if (
    platform.startsWith('linux') ||
    platform.startsWith('freebsd') ||
    platform.startsWith('sunos')
  )
    return OperatingSystem.Linux
  if (platform.startsWith('win')) return OperatingSystem.Windows
  if (
    platform.startsWith('iphone') ||
    platform.startsWith('ipad') ||
    platform.startsWith('ipod')
  )
    return OperatingSystem.iOS
  if (platform.startsWith('android')) return OperatingSystem.Android

  return OperatingSystem.Other
}

function resolveOsFromUserAgent(): Nullable<OperatingSystem> {
  if (!globalThis || !globalThis.navigator || !('userAgent' in globalThis.navigator)) {
    return null
  }

  const userAgent = globalThis.navigator.userAgent
  // Android also names Linux, and an iPhone also names the Mac, so these come first
  if (userAgent.includes('Android')) return OperatingSystem.Android
  if (['iPhone', 'iPad', 'iPod'].some((device) => userAgent.includes(device)))
    return OperatingSystem.iOS
  if (userAgent.includes('X11') || userAgent.includes('Linux'))
    return OperatingSystem.Linux
  if (userAgent.includes('Win')) return OperatingSystem.Windows
  if (userAgent.includes('Mac')) return OperatingSystem.Mac
  return OperatingSystem.Other
}

export function getClientOperatingSystem() {
  if (!globalThis || !globalThis.navigator) {
    // Skipped in server-side
    return OperatingSystem.Other
  }

  const osFromPlatform = resolveOsFromPlatform()

  // If Linux it could actually be Android, so let's check userAgent
  if (
    osFromPlatform &&
    ![OperatingSystem.Other, OperatingSystem.Linux].includes(osFromPlatform)
  ) {
    return osFromPlatform
  }

  const userAgentPlatform = resolveOsFromUserAgent()
  return userAgentPlatform || OperatingSystem.Other
}

/**
 * Check if user is in Safari browser
 */
export function isSafari() {
  if (!globalThis || !globalThis.navigator || !('userAgent' in globalThis.navigator)) {
    return false
  }

  const userAgent = globalThis.navigator.userAgent
  return /^((?!chrome|android).)*safari/i.test(userAgent)
}

/**
 * Check if user is in Brave browser
 */
export function isBrave() {
  if (!globalThis || !globalThis.navigator || !('brave' in globalThis.navigator)) {
    return false
  }

  const braveObj = get(globalThis.navigator, 'brave')
  if (!braveObj) return false

  return !!get(braveObj, 'isBrave', false)
}

export const isBraveOrSafari = () => isBrave() || isSafari()
