import { describe, test, expect, vi } from 'vitest'
import { Base, Item } from '../types/types.js'
import { ObjectLoader2 } from './objectLoader2.js'
import { ObjectLoader2Factory } from './objectLoader2Factory.js'
import { IndexedDatabase } from './stages/indexedDatabase.js'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { MemoryDatabase } from './stages/memory/memoryDatabase.js'
import { MemoryDownloader } from './stages/memory/memoryDownloader.js'
import { DefermentManager } from '../deferment/defermentManager.js'

describe('objectloader2', () => {
  test('can get a root object from cache', async () => {
    const rootId = 'baseId'
    const rootBase: Base = { id: 'baseId', speckle_type: 'type' }
    const downloader = new MemoryDownloader(
      rootId,
      new Map<string, Base>([[rootId, rootBase]])
    )
    const loader = new ObjectLoader2({
      rootId,
      downloader,
      deferments: new DefermentManager(() => {}),
      database: new IndexedDatabase({
        indexedDB: new IDBFactory(),
        keyRange: IDBKeyRange
      })
    })
    const x = await loader.getRootObject()
    await loader.disposeAsync()
    expect(x).toMatchSnapshot()
  })

  test('can get a root object from downloader', async () => {
    const rootId = 'baseId'
    const rootBase: Base = { id: 'baseId', speckle_type: 'type' }
    const downloader = new MemoryDownloader(
      rootId,
      new Map<string, Base>([[rootId, rootBase]])
    )
    const loader = new ObjectLoader2({
      rootId,
      downloader,
      deferments: new DefermentManager(() => {}),
      database: new IndexedDatabase({
        indexedDB: new IDBFactory(),
        keyRange: IDBKeyRange
      })
    })
    const x = await loader.getRootObject()
    await loader.disposeAsync()
    expect(x).toMatchSnapshot()
  })

  test('can get single object from cache using iterator', async () => {
    const rootId = 'baseId'
    const rootBase: Base = { id: 'baseId', speckle_type: 'type' }

    const downloader = new MemoryDownloader(
      rootId,
      new Map<string, Base>([[rootId, rootBase]])
    )
    const loader = new ObjectLoader2({
      rootId,
      downloader,
      deferments: new DefermentManager(() => {}),
      database: new IndexedDatabase({
        indexedDB: new IDBFactory(),
        keyRange: IDBKeyRange
      })
    })
    const r = []
    for await (const x of loader.getObjectIterator()) {
      r.push(x)
      if (r.length >= 1) {
        break
      }
    }
    await loader.disposeAsync()

    expect(r).toMatchSnapshot()
  })

  test('can get root/child object from memory cache using iterator and getObject', async () => {
    const child1Base = { id: 'child1Id', speckle_type: 'type' } as Base
    const child1 = { baseId: 'child1Id', base: child1Base } as unknown as Item

    const rootId = 'rootId'
    const rootBase: Base = {
      id: 'rootId',
      speckle_type: 'type',
      __closure: { child1Id: 100 }
    }
    const root = {
      baseId: rootId,
      base: rootBase
    } as Item

    const records: Map<string, Base> = new Map<string, Base>()
    records.set(root.baseId, rootBase)
    records.set(child1.baseId, child1Base)

    const loader = new ObjectLoader2({
      rootId: root.baseId,
      downloader: new MemoryDownloader(rootId, records),
      database: new MemoryDatabase({ items: records }),
      deferments: new DefermentManager(() => {})
    })

    const r = []
    const obj = loader.getObject({ id: child1.baseId })
    for await (const x of loader.getObjectIterator()) {
      r.push(x)
      if (r.length >= 2) {
        break
      }
    }
    await loader.disposeAsync()

    expect(obj).toBeDefined()
    expect(r).toMatchSnapshot()
    const obj2 = await obj
    expect(obj2).toBe(child1Base)
    expect(obj2).toMatchSnapshot()
  })

  test('can get root/child object from memory downloader using iterator and getObject', async () => {
    const child1Base = { id: 'child1Id', speckle_type: 'type' } as Base
    const child1 = { baseId: 'child1Id', base: child1Base } as unknown as Item

    const rootId = 'rootId'
    const rootBase: Base = {
      id: 'rootId',
      speckle_type: 'type',
      __closure: { child1Id: 100 }
    }
    const root = {
      baseId: rootId,
      base: rootBase
    } as unknown as Item

    const records: Map<string, Base> = new Map<string, Base>()
    records.set(root.baseId, rootBase)
    records.set(child1.baseId, child1Base)

    const loader = new ObjectLoader2({
      rootId: root.baseId,
      downloader: new MemoryDownloader(rootId, records),
      database: new MemoryDatabase({ items: records }),
      deferments: new DefermentManager(() => {})
    })
    const r = []
    const obj = loader.getObject({ id: child1.baseId })
    for await (const x of loader.getObjectIterator()) {
      r.push(x)
      if (r.length >= 2) {
        break
      }
    }
    await loader.disposeAsync()

    expect(obj).toBeDefined()
    expect(r).toMatchSnapshot()
    const obj2 = await obj
    expect(obj2).toBe(child1Base)
    expect(obj2).toMatchSnapshot()
  })

  test('add extra header', async () => {
    const rootId = 'rootId'
    const rootBase: Base = {
      id: 'rootId',
      speckle_type: 'type',
      __closure: { child1Id: 100 }
    }
    const root = {
      baseId: rootId,
      base: rootBase
    } as Item

    const records: Map<string, Base> = new Map<string, Base>()
    records.set(root.baseId, rootBase)
    const headers = new Headers()
    headers.set('x-test', 'asdf')
    const loader = new ObjectLoader2({
      rootId: root.baseId,
      downloader: new MemoryDownloader(rootId, records),
      database: new IndexedDatabase({
        indexedDB: new IDBFactory(),
        keyRange: IDBKeyRange
      }),
      deferments: new DefermentManager(() => {})
    })
    const x = await loader.getRootObject()
    await loader.disposeAsync()
    expect(x).toMatchSnapshot()
  })

  test('createFromJSON test', async () => {
    const root = `{
  "list": [{
    "speckle_type": "reference",
    "referencedId": "0e61e61edee00404ec6e0f9f594bce24",
    "__closure": null
  }],
  "list2": [{
    "speckle_type": "reference",
    "referencedId": "f70738e3e3e593ac11099a6ed6b71154",
    "__closure": null
  }],
  "arr": null,
  "detachedProp": null,
  "detachedProp2": null,
  "attachedProp": null,
  "crazyProp": null,
  "applicationId": "1",
  "speckle_type": "Speckle.Core.Tests.Unit.Models.BaseTests+SampleObjectBase2",
  "dynamicProp": 123,
  "id": "efeadaca70a85ae6d3acfc93a8b380db",
  "__closure": {
    "0e61e61edee00404ec6e0f9f594bce24": 100,
    "f70738e3e3e593ac11099a6ed6b71154": 100
  }
}`

    const list1 = `{
  "data": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0],
  "applicationId": null,
  "speckle_type": "Speckle.Core.Models.DataChunk",
  "id": "0e61e61edee00404ec6e0f9f594bce24"
}`

    const list2 = `{
  "data": [1.0, 10.0],
  "applicationId": null,
  "speckle_type": "Speckle.Core.Models.DataChunk",
  "id": "f70738e3e3e593ac11099a6ed6b71154"
}`
    const rootObj = JSON.parse(root) as Base
    const list1Obj = JSON.parse(list1) as Base
    const list2Obj = JSON.parse(list2) as Base

    const loader = ObjectLoader2.createFromObjects([rootObj, list1Obj, list2Obj])
    const r = []
    for await (const x of loader.getObjectIterator()) {
      r.push(x)
    }
    await loader.disposeAsync()
    expect(r).toMatchSnapshot()
  })
})

describe('objectloader2 with an unusual root', () => {
  test('gives only the root when it has no children', async () => {
    const root: Base = { id: 'root', speckle_type: 'Base' }
    const loader = ObjectLoader2.createFromJSON(JSON.stringify([root]))

    const objects = []
    for await (const object of loader.getObjectIterator()) objects.push(object)

    expect(objects).toEqual([root])
    expect(await loader.getTotalObjectCount()).toBe(1)
    await loader.disposeAsync()
  })

  test('gives nothing when the root has no content', async () => {
    const downloader = new MemoryDownloader('root', new Map())
    downloader.downloadSingle = (): Promise<Item> => Promise.resolve({ baseId: 'root' })
    const loader = new ObjectLoader2({
      rootId: 'root',
      downloader,
      database: new MemoryDatabase(),
      deferments: new DefermentManager(() => {})
    })

    const objects = []
    for await (const object of loader.getObjectIterator()) objects.push(object)

    expect(objects).toEqual([])
    expect(await loader.getTotalObjectCount()).toBe(1)
    await loader.disposeAsync()
  })
})

test('tells when the objects that are stored already cannot be read', async () => {
  const root: Base = { id: 'root', speckle_type: 'Base', __closure: { child: 1 } }
  const database = new MemoryDatabase()
  database.getAll = (ids): Promise<(Item | undefined)[]> =>
    ids[0] === 'root'
      ? Promise.resolve([{ baseId: 'root', base: root }])
      : Promise.reject(new Error('The database is broken'))
  const loader = new ObjectLoader2({
    rootId: 'root',
    downloader: new MemoryDownloader('root', new Map()),
    database,
    deferments: new DefermentManager(() => {})
  })
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

  const ids: string[] = []
  const child = expect(loader.getObject({ id: 'child' })).rejects.toThrow(
    'The database is broken'
  )
  await expect(
    (async (): Promise<void> => {
      for await (const { id } of loader.getObjectIterator()) {
        ids.push(id)
        // who reads the objects may also wait for one of them
        await child
      }
    })()
  ).rejects.toThrow('The database is broken')

  expect(ids).toEqual(['root'])
  // nothing more is read after an error, so this would wait for ever
  await expect(loader.getObject({ id: 'another' })).rejects.toThrow(
    'The database is broken'
  )
  logged.mockRestore()
  await loader.disposeAsync()
})

test('tells who waits for an object that the root object cannot be downloaded', async () => {
  const loader = ObjectLoader2Factory.createFromUrl({
    serverUrl: 'http://server.example',
    streamId: 'project',
    objectId: 'root',
    options: {
      useCache: false,
      fetch: (): Promise<Response> => Promise.resolve(new Response('', { status: 401 }))
    }
  })
  const child = expect(loader.getObject({ id: 'child' })).rejects.toThrow(
    'You do not have access!'
  )

  await expect(loader.getTotalObjectCount()).rejects.toThrow('You do not have access!')

  await child
  await loader.disposeAsync()
})

test('tells who waits for an object that the loader was closed', async () => {
  const loader = ObjectLoader2Factory.createFromUrl({
    serverUrl: 'http://server.example',
    streamId: 'project',
    objectId: 'root',
    options: { useCache: false }
  })
  const child = expect(loader.getObject({ id: 'child' })).rejects.toThrow(
    'The loader was closed'
  )

  await loader.disposeAsync()

  await child
})

test.each([[undefined], ['no connection'], [new Error('no connection')]])(
  'gives an error also if the download fails with %s',
  async (reason) => {
    const root: Base = { id: 'root', speckle_type: 'Base', __closure: { child: 1 } }
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const loader = ObjectLoader2Factory.createFromUrl({
      serverUrl: 'http://server.example',
      streamId: 'project',
      objectId: 'root',
      options: {
        indexedDB: new IDBFactory(),
        keyRange: IDBKeyRange,
        fetch: (_url, init): Promise<Response> =>
          init?.method === 'POST'
            ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
              Promise.reject(reason)
            : Promise.resolve(new Response(JSON.stringify(root)))
      }
    })

    const objects = loader.getObjectIterator()
    expect((await objects.next()).value).toEqual(root)
    const error: unknown = await objects.next().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    if (reason) expect((error as Error).message).toContain('no connection')

    logged.mockRestore()
    await loader.disposeAsync()
  }
)

test('gives all objects also if none can be stored', async () => {
  const root: Base = { id: 'root', speckle_type: 'Base', __closure: { child: 1 } }
  const child: Base = { id: 'child', speckle_type: 'Base' }
  const database = new MemoryDatabase()
  database.putAll = (): Promise<void> => Promise.reject(new Error('The disk is full'))
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const loader = new ObjectLoader2({
    rootId: 'root',
    downloader: new MemoryDownloader(
      'root',
      new Map([
        ['root', root],
        ['child', child]
      ])
    ),
    database,
    deferments: new DefermentManager(() => {})
  })

  const objects: Base[] = []
  for await (const object of loader.getObjectIterator()) objects.push(object)

  expect(objects).toEqual([root, child])
  await loader.disposeAsync()
  logged.mockRestore()
})
