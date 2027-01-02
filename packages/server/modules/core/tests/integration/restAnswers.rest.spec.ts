import { db } from '@/db/knex'
import { Objects } from '@/modules/core/dbSchema'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import {
  buildBasicTestUser,
  createAuthTokenForUser,
  createTestUser
} from '@/test/authHelper'
import { beforeEachContext } from '@/test/hooks'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { isString } from 'lodash-es'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

describe('Answers of the REST API @api-rest', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const owner = buildBasicTestUser()
  const stranger = buildBasicTestUser()
  let server: Server
  let stream: BasicTestStream

  const root = { id: cryptoRandomString({ length: 32 }), name: 'root', size: 1 }
  const child = { id: cryptoRandomString({ length: 32 }), name: 'child', size: 2 }

  before(async () => {
    const { app } = await beforeEachContext()
    server = createServer(app).listen(0)
    for (const user of [admin, owner, stranger]) await createTestUser(user)
    stream = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    await db(Objects.name).insert([
      {
        id: root.id,
        streamId: stream.id,
        speckleType: 'Base',
        data: { ...root, __closure: { [child.id]: 1 } }
      },
      { id: child.id, streamId: stream.id, speckleType: 'Base', data: child }
    ])
  })

  after(() => {
    server.closeAllConnections()
    server.close()
  })

  const ask = async (
    path: string,
    {
      body,
      as,
      type = 'application/json'
    }: { body?: string | object; as?: BasicTestUser; type?: string } = {}
  ) => {
    const { port } = server.address() as AddressInfo
    return await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': type,
        ...(as
          ? { Authorization: `Bearer ${await createAuthTokenForUser(as.id)}` }
          : {})
      },
      body: isString(body) || !body ? body : JSON.stringify(body)
    })
  }

  describe('to a download of objects', () => {
    it('are a list, with the asked object first', async () => {
      const res = await ask(`/objects/${stream.id}/${root.id}`, { as: owner })
      expect(res.status).to.equal(200)
      const [first, ...others] = (await res.json()) as unknown[]
      expect(first).to.deep.include(root)
      expect(others).to.deep.equal([child])
    })

    it('are a list of those that were named', async () => {
      const body = { objects: JSON.stringify([child.id]) }
      const res = await ask(`/api/getobjects/${stream.id}`, { body, as: owner })
      expect(res.status).to.equal(200)
      expect(await res.json()).to.deep.equal([child])
    })

    it('have one object, if it exists', async () => {
      const get = async (id: string) =>
        await ask(`/objects/${stream.id}/${id}/single`, { as: owner })
      const res = await get(child.id)
      expect(res.status).to.equal(200)
      expect(await res.json()).to.deep.include(child)

      const unknown = cryptoRandomString({ length: 32 })
      expect((await get(unknown)).status).to.equal(404)
      const all = await ask(`/objects/${stream.id}/${unknown}`, { as: owner })
      expect(all.status).to.equal(404)
    })

    const masks = [
      { what: 'all', attributeMask: undefined, expected: child },
      {
        what: 'only some',
        attributeMask: { include: ['name'] },
        expected: { name: child.name }
      },
      {
        what: 'not some',
        attributeMask: { exclude: ['name'] },
        expected: { id: child.id, size: child.size }
      }
    ]
    masks.forEach(({ what, attributeMask, expected }) =>
      it(`can have ${what} of the properties`, async () => {
        const body = { objectIds: [child.id], attributeMask }
        const path = `/api/v2/projects/${stream.id}/object-stream`
        const res = await ask(path, { body, as: owner })
        expect(res.status).to.equal(200)
        const [id, data, ...rest] = (await res.text()).trimEnd().split('\t')
        expect(id).to.equal(child.id)
        expect(JSON.parse(data)).to.deep.equal(expected)
        expect(rest).to.deep.equal([])
      })
    )

    it('refuse who cannot read the project', async () => {
      const requests: [path: string, body?: object][] = [
        [`/objects/${stream.id}/${root.id}`],
        [`/objects/${stream.id}/${root.id}/single`],
        [`/api/getobjects/${stream.id}`, { objects: JSON.stringify([child.id]) }],
        [`/api/v2/projects/${stream.id}/object-stream`, { objectIds: [child.id] }]
      ]
      for (const [path, body] of requests) {
        const anonymous = await ask(path, { body })
        expect(anonymous.status, path).to.be.oneOf([401, 403])
        const refused = await ask(path, { body, as: stranger })
        expect(refused.status, path).to.be.oneOf([401, 403])
        expect(await refused.text()).to.not.include(child.name)
      }
    })
  })

  describe('to a wrong request', () => {
    const expectError = async (res: Response, status: number) => {
      expect(res.status).to.equal(status)
      const { error } = (await res.json()) as { error: Record<string, unknown> }
      expect(error.message).to.be.a('string')
      // Only the developers of the server see more
      expect(error).to.have.all.keys('message', 'code')
    }

    it('say that the body is not JSON', async () => {
      const path = `/api/getobjects/${stream.id}`
      await expectError(await ask(path, { body: '{"objects": [' }), 400)
    })

    it('say that the address is not valid', async () => {
      await expectError(await ask('/objects/%zz/id'), 400)
    })

    it('say that the form is not written in a known way', async () => {
      const type = 'application/x-www-form-urlencoded; charset=unknown'
      await expectError(await ask('/api/ping', { body: 'a=b', type }), 415)
    })
  })

  it('show the state of the background work to administrators only', async () => {
    const get = async (as?: BasicTestUser) => await ask('/api/admin/bull-jobs', { as })
    expect((await get()).status).to.be.oneOf([401, 403])
    expect((await get(owner)).status).to.equal(403)
    const res = await get(admin)
    expect(res.status).to.equal(200)
    expect(await res.text()).to.include('<html')
  })

  it('tell that the server is there', async () => {
    const res = await ask('/api/ping')
    expect(res.status).to.equal(200)
    expect(await res.text()).to.equal('pong')
  })
})
