import { db } from '@/db/knex'
import { Objects } from '@/modules/core/dbSchema'
import type { SpeckleObject } from '@/modules/core/domain/objects/types'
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
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { gzipSync } from 'node:zlib'

const sizeVariable = 'MAX_OBJECT_UPLOAD_FILE_SIZE_MB'

describe('Object uploads @api-rest', () => {
  const sizeBefore = process.env[sizeVariable]
  let server: Server
  let url: string
  let token: string
  let projectId: string

  before(async () => {
    process.env[sizeVariable] = '1'
    const { app } = await beforeEachContext()
    server = createServer(app).listen(0)
    const user = buildBasicTestUser()
    await createTestUser(user)
    token = await createAuthTokenForUser(user.id)
    const project = await createTestStream({ name: 'uploads' } as BasicTestStream, user)
    projectId = project.id
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/objects/${
      project.id
    }`
  })

  after(() => {
    server.closeAllConnections()
    server.close()
    if (sizeBefore === undefined) delete process.env[sizeVariable]
    else process.env[sizeVariable] = sizeBefore
  })

  const buildObject = (text = 'text') => ({
    id: cryptoRandomString({ length: 32 }),
    // eslint-disable-next-line camelcase
    speckle_type: 'Base',
    text
  })
  type Part = { type: string; content: string | Buffer<ArrayBuffer> }
  const json = (content: unknown): Part => ({
    type: 'application/json',
    content: JSON.stringify(content)
  })
  const gzip = (content: string): Part => ({
    type: 'application/gzip',
    content: gzipSync(content)
  })

  const post = async (body: BodyInit, headers?: Record<string, string>) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...headers, Authorization: `Bearer ${token}` },
      body,
      signal: AbortSignal.timeout(5000)
    })
    return { status: response.status, text: await response.text() }
  }
  const upload = async (...parts: Part[]) => {
    const form = new FormData()
    parts.forEach(({ type, content }, i) =>
      form.append(`batch${i}`, new Blob([content], { type }))
    )
    return await post(form)
  }
  const stored = async (...objects: { id: string }[]) => {
    const rows = await db<SpeckleObject>(Objects.name)
      .select('data')
      .where({ streamId: projectId })
      .whereIn(
        'id',
        objects.map(({ id }) => id)
      )
    return rows.map(({ data }) => data)
  }

  const types = ['text/plain', 'application/json', 'application/octet-stream']
  types.forEach((type) =>
    it(`takes objects as ${type}`, async () => {
      const object = buildObject()
      const res = await upload({ ...json([object]), type })
      expect(res).to.deep.equal({ status: 201, text: '' })
      expect(await stored(object)).to.deep.equal([object])
    })
  )

  it('takes objects that are compressed', async () => {
    const object = buildObject()
    const res = await upload(gzip(JSON.stringify([object])))
    expect(res).to.deep.equal({ status: 201, text: '' })
    expect(await stored(object)).to.deep.equal([object])
  })

  it('takes several batches at once', async () => {
    const objects = [buildObject(), buildObject(), buildObject()]
    const [first, second, third] = objects
    const res = await upload(
      json([first]),
      gzip(JSON.stringify([second])),
      json([third])
    )
    expect(res.status).to.equal(201)
    expect(await stored(...objects)).to.have.deep.members(objects)
  })

  it('keeps text that is not English as it is', async () => {
    // A text comes in several pieces, and the borders can be in the middle of a character
    const objects = ['', 'a', 'ab'].map((start) =>
      buildObject(start + '建'.repeat(100_000))
    )
    for (const object of objects) {
      expect((await upload(json([object]))).status).to.equal(201)
    }
    expect(await stored(...objects)).to.have.deep.members(objects)
  })

  const megabyte = 1024 * 1024
  const refused: { what: string; part: Part; status: number; text: string }[] = [
    {
      what: 'of another type',
      part: { type: 'image/png', content: '[]' },
      status: 400,
      text: 'Invalid ContentType header'
    },
    {
      what: 'that is not JSON',
      part: { type: 'text/plain', content: 'text' },
      status: 400,
      text: 'not in JSON format'
    },
    {
      what: 'that is not a list',
      part: json({}),
      status: 400,
      text: 'expected to be wrapped in a JSON array'
    },
    {
      what: 'that is too large',
      part: json([buildObject('a'.repeat(megabyte))]),
      status: 413,
      text: 'File size too large'
    },
    {
      what: 'with an object without a valid ID',
      part: json([{ id: 'short' }]),
      status: 400,
      text: 'Invalid object ID'
    },
    {
      what: 'with something that is not an object',
      part: json([null]),
      status: 400,
      text: 'Error inserting object in the database'
    },
    {
      what: 'that is compressed in another way',
      part: { type: 'application/gzip', content: 'text' },
      status: 400,
      text: 'Failed to parse data'
    },
    {
      what: 'that is compressed and not JSON',
      part: gzip('text'),
      status: 400,
      text: 'not in JSON format'
    },
    {
      what: 'that is compressed and not a list',
      part: gzip('{}'),
      status: 400,
      text: 'expected to be wrapped in a JSON array'
    },
    {
      what: 'that is compressed and too large after that',
      part: gzip(JSON.stringify([buildObject('a'.repeat(megabyte))])),
      status: 413,
      text: 'File size too large'
    }
  ]
  refused.forEach(({ what, part, status, text }) =>
    it(`refuses a batch ${what}, and stores nothing after it`, async () => {
      const next = buildObject()
      const res = await upload(part, json([next]))
      expect(res.status).to.equal(status)
      expect(res.text).to.contain(text)
      expect(await stored(next)).to.deep.equal([])
    })
  )

  it('takes a batch of the maximum size', async () => {
    for (const pack of [json, (batch: unknown) => gzip(JSON.stringify(batch))]) {
      const object = buildObject('')
      object.text = 'a'.repeat(megabyte - JSON.stringify([object]).length)
      expect((await upload(pack([object]))).status).to.equal(201)
      expect(await stored(object)).to.deep.equal([object])
    }
  })

  it('does not store a batch that is too large', async () => {
    const object = buildObject('a'.repeat(megabyte))
    for (const part of [json([object]), gzip(JSON.stringify([object]))]) {
      expect((await upload(part)).status).to.equal(413)
      expect(await stored(object)).to.deep.equal([])
    }
  })

  it('refuses an upload that ends too early', async () => {
    const object = buildObject()
    const headers = { 'Content-Type': 'multipart/form-data; boundary=border' }
    const start = [
      '--border',
      'Content-Disposition: form-data; name="batch"; filename="batch"',
      'Content-Type: application/json',
      '',
      JSON.stringify([object])
    ].join('\r\n')
    const res = await post(start, headers)
    expect(res.status).to.equal(400)
    expect(JSON.parse(res.text).error).to.contain('Upload request error')
    expect(await stored(object)).to.deep.equal([])

    expect((await post(`${start}\r\n--border--`, headers)).status).to.equal(201)
    expect(await stored(object)).to.deep.equal([object])
  })
})
