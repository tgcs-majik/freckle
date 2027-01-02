import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { ObjectLoader2Factory } from '../index.js'
import { Base } from '../types/types.js'

describe('e2e', () => {
  const childIds = Array.from({ length: 1327 }, (_, i) => `child${i}`)
  const root: Base = {
    id: 'root',
    speckle_type: 'Base',
    __closure: Object.fromEntries(childIds.map((id) => [id, 1]))
  }

  // answers over HTTP the way the Speckle server does
  const requests: string[] = []
  let server: Server
  let slowId = ''
  let answer: (res: ServerResponse, objectIds: string[]) => boolean = () => false
  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`)
      if (req.method === 'GET') return res.end(JSON.stringify(root))
      void text(req).then(async (body) => {
        const { objectIds } = JSON.parse(body) as { objectIds: string[] }
        if (answer(res, objectIds)) return
        for (const id of objectIds) {
          if (id === slowId) await new Promise((resolve) => setTimeout(resolve, 500))
          const next = {
            speckle_type: 'reference',
            referencedId: id.replace(/0$/, '1')
          }
          res.write(`${id}\t${JSON.stringify({ id, speckle_type: 'Base', next })}\n`)
        }
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  })
  afterAll(() => server.close())

  test('download small model', async () => {
    const { port } = server.address() as AddressInfo
    const loader = ObjectLoader2Factory.createFromUrl({
      serverUrl: `http://127.0.0.1:${port}`,
      streamId: 'project',
      objectId: root.id,
      options: { indexedDB: new IDBFactory(), keyRange: IDBKeyRange }
    })

    const early = loader.getObject({ id: 'child7' })
    const bases: Base[] = []
    for await (const obj of loader.getObjectIterator()) bases.push(obj)

    expect(await loader.getTotalObjectCount()).toBe(1328)
    expect(bases.map(({ id }) => id).sort()).toEqual([root.id, ...childIds].sort())
    expect((await early).id).toBe('child7')
    expect((await loader.getObject({ id: 'child1326' })).id).toBe('child1326')
    expect(new Set(requests)).toEqual(
      new Set([
        'GET /objects/project/root/single',
        'POST /api/v2/projects/project/object-stream/'
      ])
    )
    await loader.disposeAsync()
  })

  test('gives each object once when one refers to another that comes later', async () => {
    // a slow answer, so that the loader looks for the reference before it is there
    slowId = 'child1000'
    const { port } = server.address() as AddressInfo
    const loader = ObjectLoader2Factory.createFromUrl({
      serverUrl: `http://127.0.0.1:${port}`,
      streamId: 'project',
      objectId: root.id,
      options: { indexedDB: new IDBFactory(), keyRange: IDBKeyRange }
    })

    const ids: string[] = []
    for await (const { id } of loader.getObjectIterator()) ids.push(id)

    expect(ids.sort()).toEqual([root.id, ...childIds].sort())
    await loader.disposeAsync()
  })

  describe('tells why it failed, and does not wait for ever', () => {
    afterEach(() => {
      answer = (): boolean => false
      vi.restoreAllMocks()
    })
    const line = (id: string): string =>
      `${id}\t${JSON.stringify({ id, speckle_type: 'Base' })}\n`

    const load = async (): Promise<{ ids: string[]; reason?: string }> => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { port } = server.address() as AddressInfo
      const loader = ObjectLoader2Factory.createFromUrl({
        serverUrl: `http://127.0.0.1:${port}`,
        streamId: 'project',
        objectId: root.id,
        options: { indexedDB: new IDBFactory(), keyRange: IDBKeyRange }
      })
      const ids: string[] = []
      try {
        for await (const { id } of loader.getObjectIterator()) ids.push(id)
        return { ids }
      } catch (e) {
        return { ids, reason: (e as Error).message }
      } finally {
        await loader.disposeAsync()
      }
    }

    test('without access', async () => {
      answer = (res): boolean => {
        res.writeHead(401).end()
        return true
      }
      expect(await load()).toEqual({
        ids: [root.id],
        reason: 'You do not have access!'
      })
    })

    test('when objects are missing', async () => {
      answer = (res, [first]): boolean => {
        res.end(line(first))
        return true
      }
      const { ids, reason } = await load()
      expect(ids).toEqual([root.id, childIds[0]])
      expect(reason).toContain('Items requested were not downloaded: child1,child2')
    })

    test('when the connection breaks', async () => {
      answer = (res, [first]): boolean => {
        res.write(line(first), () => res.destroy())
        return true
      }
      const { ids, reason } = await load()
      expect(ids).toEqual([root.id, childIds[0]])
      expect(reason).toBe('terminated')
    })
  })
})
