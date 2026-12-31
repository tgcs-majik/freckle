import { db } from '@/db/knex'
import { Objects } from '@/modules/core/dbSchema'
import { postgresMaxConnections } from '@/modules/shared/helpers/envHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestUser } from '@/test/authHelper'
import { beforeEachContext } from '@/test/hooks'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import type { Knex } from 'knex'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

describe('Object downloads @api-rest', () => {
  const rootId = cryptoRandomString({ length: 32 })
  const childIds = Array.from({ length: 200 }, () => cryptoRandomString({ length: 32 }))
  let server: Server
  let port: number
  let streamId: string

  before(async () => {
    const { app } = await beforeEachContext()
    server = createServer(app).listen(0)
    port = (server.address() as AddressInfo).port
    const user = await createTestUser()
    const stream = { name: 'big', isPublic: true } as BasicTestStream
    await createTestStream(stream, user)
    streamId = stream.id
    // More than fits in the buffers between the database and the client, also when compressed
    await db(Objects.name).insert([
      {
        id: rootId,
        streamId,
        speckleType: 'Base',
        data: {
          id: rootId,
          __closure: Object.fromEntries(childIds.map((id) => [id, 1]))
        }
      },
      ...childIds.map((id) => ({
        id,
        streamId,
        speckleType: 'Base',
        data: { id, noise: randomBytes(100_000).toString('base64') }
      }))
    ])
  })

  const badLists: Record<string, (ids: number[]) => object> = {
    '/api/getobjects': (ids) => ({ objects: JSON.stringify(ids) }),
    '/api/v2/projects': (ids) => ({ objectIds: ids })
  }
  Object.entries(badLists).forEach(([path, body]) =>
    it(`${path} gives one short error for a long list of bad ids`, async () => {
      const suffix = path.includes('v2') ? '/object-stream' : ''
      const response = await fetch(
        `http://127.0.0.1:${port}${path}/${streamId}${suffix}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body(Array<number>(1000).fill(1)))
        }
      )
      expect(response.status).to.equal(400)
      expect((await response.text()).length).to.be.lessThan(1000)
    })
  )

  after(() => {
    server.closeAllConnections()
    server.close()
  })

  const routes: Record<string, () => { method: string; path: string; body?: object }> =
    {
      'GET /objects': () => ({ method: 'GET', path: `/objects/${streamId}/${rootId}` }),
      'POST /api/getobjects': () => ({
        method: 'POST',
        path: `/api/getobjects/${streamId}`,
        body: { objects: JSON.stringify(childIds) }
      }),
      'POST /api/v2/projects/:id/object-stream': () => ({
        method: 'POST',
        path: `/api/v2/projects/${streamId}/object-stream`,
        body: { objectIds: childIds }
      })
    }

  Object.entries(routes).forEach(([name, route]) => {
    const download = async () => {
      const { method, path, body } = route()
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Accept: 'text/plain' },
        body: body && JSON.stringify(body)
      })
      expect(response.status).to.equal(200)
      return response
    }
    const askAndLeave = async (leaveAfterMs = 0) => {
      const { method, path, body } = route()
      const content = body ? JSON.stringify(body) : ''
      const socket = connect(port, '127.0.0.1')
      await new Promise((resolve) =>
        socket.write(
          `${method} ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${content.length}\r\n\r\n${content}`,
          resolve
        )
      )
      if (leaveAfterMs) await sleep(leaveAfterMs)
      socket.destroy()
      await once(socket, 'close')
    }
    const expectFreeConnections = async () => {
      const { pool } = db.client as Knex.Client
      const used = () => (pool as { numUsed: () => number }).numUsed()
      for (let i = 0; i < 50 && used(); i++) await sleep(100)
      expect(used(), 'connections that are still in use').to.equal(0)
    }

    it(`${name} sends all objects`, async () => {
      const lines = (await (await download()).text()).trimEnd().split('\n')
      const ids = lines.map((line) => line.split('\t')[0]).filter((id) => id !== rootId)
      expect(ids).to.have.members(childIds)
    })

    it(`${name} frees the database when the client leaves during the download`, async () => {
      for (let i = 0; i <= postgresMaxConnections(); i++) {
        await (await download()).body!.cancel()
      }
      await expectFreeConnections()
    })

    it(`${name} frees the database when the client leaves before the answer`, async () => {
      for (let i = 0; i <= postgresMaxConnections(); i++) await askAndLeave()
      await sleep(500)
      await expectFreeConnections()
    })

    it(`${name} frees the database when clients leave while it is busy`, async () => {
      // The first ones take all connections, the others wait for one
      await Promise.all(
        Array.from({ length: 3 * postgresMaxConnections() }, () => askAndLeave(500))
      )
      await sleep(500)
      await expectFreeConnections()
    })
  })
})
