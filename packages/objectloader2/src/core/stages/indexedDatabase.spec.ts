import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBDatabase, IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'

import { Base, Item } from '../../types/types.js'
import { IndexedDatabase, IndexedDatabaseOptions } from './indexedDatabase.js'

// Mock Item
const defaultItem = (id: string): Item => ({
  baseId: id,
  base: { foo: 'bar' } as unknown as Base
})

describe('IndexedDatabase', () => {
  let db: IndexedDatabase
  let options: IndexedDatabaseOptions

  beforeEach(() => {
    options = { indexedDB: new IDBFactory(), keyRange: IDBKeyRange }
    db = new IndexedDatabase(options)
  })

  afterEach(() => {
    db.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('should add and get multiple items', async () => {
    const items = [defaultItem('id1'), defaultItem('id2')]
    await db.putAll(items)
    const result = await db.getAll(['id1', 'id2'])
    expect(result).toMatchSnapshot()
    expect(result).toEqual(items)
  })

  it('should dispose without error', () => {
    expect(() => db.dispose()).not.toThrow()
  })

  it('should find nothing for no ids', async () => {
    expect(await db.getAll([])).toEqual([])
  })

  it('should use the IndexedDB of the browser when it gets none', async () => {
    vi.stubGlobal('indexedDB', options.indexedDB)
    db = new IndexedDatabase({})

    await db.putAll([defaultItem('id1')])

    expect(await db.getAll(['id1'])).toEqual([defaultItem('id1')])
  })

  /** Leaves a cache behind, as another version of the loader made it */
  const leaveCache = (version: number): Promise<void> =>
    new Promise((resolve) => {
      const request = options.indexedDB!.open('speckle-cache', version)
      request.onupgradeneeded = (): void => {
        request.result.createObjectStore('cache', { keyPath: 'another' })
      }
      request.onsuccess = (): void => {
        request.result.close()
        resolve()
      }
    })

  it('should replace a database that it cannot open', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue()
    await leaveCache(2)

    await db.putAll([defaultItem('id1')])

    expect(await db.getAll(['id1'])).toEqual([defaultItem('id1')])
    expect(warn).toHaveBeenCalledOnce()
  })

  it('should fail when it can neither open nor delete the database', async () => {
    vi.spyOn(console, 'warn').mockReturnValue()
    await leaveCache(2)
    vi.spyOn(options.indexedDB!, 'deleteDatabase').mockImplementation(() => {
      const request = {} as IDBOpenDBRequest
      queueMicrotask(() => {
        request.onerror?.(new Event('error'))
      })
      return request
    })

    await expect(db.getAll(['id1'])).rejects.toBe(
      'Failed to delete and reopen database: speckle-cache'
    )
  })

  it('should replace the old store once its own version goes up', async () => {
    await leaveCache(1)
    // it asks for version 1 today; this is what a next version will do
    const { indexedDB } = options
    const open = indexedDB!.open.bind(indexedDB)
    vi.spyOn(indexedDB!, 'open').mockImplementation((name) => open(name, 2))

    await db.putAll([defaultItem('id1')])

    expect(await db.getAll(['id1'])).toEqual([defaultItem('id1')])
  })

  it('should fail when it is disposed in the meantime', async () => {
    await db.init()
    const put = db.putAll([defaultItem('id1')])
    db.dispose()
    await expect(put).rejects.toThrow('Database not initialized')

    await db.init()
    const get = db.getAll(['id1'])
    db.dispose()
    await expect(get).rejects.toThrow('Database not initialized')
  })

  it('should fail when the database cannot write', async () => {
    await db.init()
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction')
    const put = db.putAll([defaultItem('id1')])
    await Promise.resolve()

    const { value } = transaction.mock.results[0] as { value: IDBTransaction }
    value.abort() // as the browser does when its storage is full

    await expect(put).rejects.toMatch('Transaction error')
  })

  it('should fail when the database cannot read', async () => {
    await db.init()
    const request = { error: 'broken' } as unknown as IDBRequest
    vi.spyOn(IDBObjectStore.prototype, 'get').mockReturnValue(request)
    const get = db.getAll(['id1'])
    await Promise.resolve()

    request.onerror?.(new Event('error'))

    await expect(get).rejects.toBe('Request error for id id1: broken')
  })

  it('should ask Safari for its databases until it answers', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Version/18.0 Safari/605.1.15' })
    const databases = vi
      .spyOn(options.indexedDB!, 'databases')
      .mockReturnValueOnce(new Promise(() => {})) // Safari can lose the first request

    await db.putAll([defaultItem('id1')])

    expect(databases).toHaveBeenCalledTimes(2)
    expect(await db.getAll(['id1'])).toEqual([defaultItem('id1')])
  })
})
