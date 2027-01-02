import { afterEach, describe, expect, it, vi } from 'vitest'

const realStorage = () => {
  const items = new Map<string, string>()
  return {
    setItem: (key: string, value: string) => void items.set(key, value),
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key)
  }
}

/** Imports a fresh copy of the module while globalThis.localStorage is the given getter */
const load = async (getLocalStorage: () => unknown) => {
  vi.resetModules()
  Object.defineProperty(globalThis, 'localStorage', {
    get: getLocalStorage,
    configurable: true
  })
  return (await import('./localStorage.js')).SafeLocalStorage
}

describe('SafeLocalStorage', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

  afterEach(() => {
    vi.unstubAllGlobals()
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('does not read the localStorage global outside a browser', async () => {
    // Node warns when its own localStorage is read without --localstorage-file
    const getLocalStorage = vi.fn(realStorage)

    const storage = await load(getLocalStorage)

    expect(getLocalStorage).not.toHaveBeenCalled()
    expect(storage.isRealLocalStorage).toBe(false)
  })

  it('keeps values in memory outside a browser', async () => {
    const storage = await load(realStorage)

    expect(storage.get('key')).toBeNull()
    storage.set('key', 'value')
    expect(storage.get('key')).toBe('value')
    storage.remove('key')
    expect(storage.get('key')).toBeNull()

    // Like the storage of a browser
    storage.set('key', '')
    expect(storage.get('key')).toBe('')
  })

  it('uses the localStorage of a browser', async () => {
    vi.stubGlobal('window', {})
    const browserStorage = realStorage()

    const storage = await load(() => browserStorage)
    storage.set('key', 'value')

    expect(storage.isRealLocalStorage).toBe(true)
    expect(browserStorage.getItem('key')).toBe('value')
    expect(storage.get('key')).toBe('value')
  })

  it('falls back to memory when the browser refuses access', async () => {
    vi.stubGlobal('window', {})

    const storage = await load(() => {
      throw new Error('The operation is insecure.')
    })
    storage.set('key', 'value')

    expect(storage.isRealLocalStorage).toBe(false)
    expect(storage.get('key')).toBe('value')
  })
})
