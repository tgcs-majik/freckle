import { Buffer } from 'node:buffer'
import { createServer, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { connect, type AddressInfo } from 'node:net'
import request from 'supertest'
import { expect } from 'chai'
import { beforeEachContext } from '@/test/hooks'
import { Scopes } from '@/modules/core/helpers/mainConstants'
import { db } from '@/db/knex'
import { createTokenFactory } from '@/modules/core/services/tokens'
import {
  storeApiTokenFactory,
  storeTokenScopesFactory,
  storeTokenResourceAccessDefinitionsFactory
} from '@/modules/core/repositories/tokens'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { waitForRegionUser } from '@/test/speckle-helpers/regions'
import { faker } from '@faker-js/faker'
import { createTestUser, type BasicTestUser } from '@/test/authHelper'
import cryptoRandomString from 'crypto-random-string'
import type { BlobStorageItem } from '@/modules/blobstorage/domain/types'
import { fileURLToPath } from 'url'
import type { UploadPartCommandInput } from '@aws-sdk/client-s3'
import { ListMultipartUploadsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3'
import type { ObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import { getObjectKey } from '@/modules/blobstorage/helpers/blobs'
import { getProjectObjectStorage } from '@/modules/multiregion/utils/blobStorageSelector'
import { retry } from '@speckle/shared'
import { BlobUploadStatus } from '@speckle/shared/blobs'

// The default of the AWS SDK
const storeConnections = 50

const createRandomUser = async (): Promise<BasicTestUser> => {
  const userDetails = {
    name: cryptoRandomString({ length: 10 }),
    email: `${cryptoRandomString({ length: 10, type: 'url-safe' })}@example.org`,
    password: cryptoRandomString({ length: 12 })
  }
  return createTestUser(userDetails)
}
const createToken = createTokenFactory({
  storeApiToken: storeApiTokenFactory({ db }),
  storeTokenScopes: storeTokenScopesFactory({ db }),
  storeTokenResourceAccessDefinitions: storeTokenResourceAccessDefinitionsFactory({
    db
  })
})

describe('Blobs integration @blobstorage', () => {
  let app: Express.Application
  let token: string
  let user: BasicTestUser

  const createStreamForTest = async (
    streamOwner: BasicTestUser,
    isPublic: boolean = false
  ) => {
    const stream: Partial<BasicTestStream> = {
      name: faker.company.name(),
      isPublic
    }
    await createTestStream(stream, streamOwner)
    return stream.id
  }

  before(async () => {
    ;({ app } = await beforeEachContext())
    user = await createRandomUser()
    await waitForRegionUser(user.id)
    ;({ token } = await createToken({
      userId: user.id,
      name: 'test token',
      scopes: [Scopes.Streams.Write, Scopes.Streams.Read]
    }))
  })
  it('Uploads from multipart upload', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', fileURLToPath(import.meta.resolve('@/readme.md')))
      .attach('blob2', fileURLToPath(import.meta.resolve('@/package.json')))
    expect(response.status).to.equal(201)
    expect(response.body.uploadResults).to.exist
    const uploadResults = response.body.uploadResults
    expect(uploadResults).to.have.lengthOf(2)
    expect(uploadResults.map((r: BlobStorageItem) => r.uploadStatus)).to.have.members([
      1, 1
    ])
  })

  it('Uploads more files than the store client has connections', async () => {
    const streamId = await createStreamForTest(user)
    const upload = request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
    for (let i = 0; i <= storeConnections; i++) {
      void upload.attach(`blob${i}`, Buffer.from('content'), `${i}.txt`)
    }
    const { status, body } = await upload
    expect(status).to.equal(201)
    expect(body.uploadResults.map((r: BlobStorageItem) => r.fileSize)).to.deep.equal(
      Array(storeConnections + 1).fill('content'.length)
    )
  })

  it('Errors for too big files, file is deleted', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(114_857_601, 'asdf'), 'dummy.blob')
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults
    expect(uploadResult.uploadStatus).to.equal(2)
    expect(uploadResult.uploadError).to.equal('File size limit reached')
    const blob = await request(app)
      .get(`/api/stream/${streamId}/blob/${uploadResult.blobId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(blob.status).to.equal(404)
  })

  describe('when an upload fails', () => {
    const MB = 1024 * 1024
    const eventually = (check: () => Promise<void>) => retry(check, 50, 100)
    let streamId: string
    let storage: ObjectStorage

    const upload = (...files: Array<[content: Buffer, fileName: string]>) =>
      files.reduce(
        (req, [content, fileName]) => req.attach(fileName, content, fileName),
        request(app)
          .post(`/api/stream/${streamId}/blob`)
          .set('Authorization', `Bearer ${token}`)
      )

    const refuse = (isRefused: (input: UploadPartCommandInput) => boolean) =>
      storage.client.middlewareStack.add(
        (next) => async (args) => {
          if (isRefused(args.input as UploadPartCommandInput))
            throw new Error('refused by the store')
          return next(args)
        },
        { step: 'initialize', name: 'refuse' }
      )

    const outcomes = (body: {
      uploadResults: Array<BlobStorageItem & { formKey: string }>
    }) => body.uploadResults.map((r) => [r.formKey, r.uploadStatus, r.uploadError])

    const expectNothingStored = async () => {
      const params = { Bucket: storage.bucket, Prefix: getObjectKey(streamId, '') }
      const { Uploads = [] } = await storage.client.send(
        new ListMultipartUploadsCommand(params)
      )
      const { Contents = [] } = await storage.client.send(
        new ListObjectsV2Command(params)
      )
      expect({ unfinished: Uploads.length, files: Contents.length }).to.deep.equal({
        unfinished: 0,
        files: 0
      })
    }

    beforeEach(async () => {
      streamId = (await createStreamForTest(user))!
      storage = (await getProjectObjectStorage({ projectId: streamId })).private
    })

    afterEach(() => storage.client.middlewareStack.remove('refuse'))

    it('reports a file that the store refuses, and stores the others', async () => {
      refuse(({ Body }) => Buffer.isBuffer(Body) && Body.toString() === 'bad')

      const { status, body } = await upload(
        [Buffer.from('bad'), 'bad.txt'],
        [Buffer.from('good'), 'good.txt']
      )

      expect(status).to.equal(201)
      expect(outcomes(body)).to.deep.equal([
        ['bad.txt', BlobUploadStatus.Error, 'The file could not be stored'],
        ['good.txt', BlobUploadStatus.Completed, undefined]
      ])
    })

    it('reports a big file of which the store refuses a part', async () => {
      refuse(({ PartNumber }) => PartNumber === 2)

      const { status, body } = await upload([Buffer.alloc(40 * MB), 'big.bin'])

      expect(status).to.equal(201)
      expect(body.uploadResults).to.have.lengthOf(1)
      expect(body.uploadResults[0].uploadStatus).to.equal(BlobUploadStatus.Error)
      await expectNothingStored()
    })

    /** PostgreSQL has no text with a zero byte in it */
    const nameThatTheDatabaseRefuses = `filename*=utf-8''a%00b`

    /** Sends the start of an upload, and gives the request as the server sees it */
    const startUpload = async (fileName: string) => {
      const server = createServer(app).listen(0)
      const requested = once(server, 'request') as Promise<[IncomingMessage]>
      const client = connect((server.address() as AddressInfo).port, '127.0.0.1')
      client.write(
        [
          `POST /api/stream/${streamId}/blob HTTP/1.1`,
          'Host: 127.0.0.1',
          `Authorization: Bearer ${token}`,
          'Content-Type: multipart/form-data; boundary=XXX',
          `Content-Length: ${40 * MB}`,
          '',
          '--XXX',
          `Content-Disposition: form-data; name="a"; ${fileName}`,
          '',
          ''
        ].join('\r\n')
      )
      client.write(Buffer.alloc(18 * MB))
      const [serverRequest] = await requested
      return { client, serverRequest, server }
    }

    it('reports a file that the database refuses, and stores the others', async () => {
      const { status, body } = await request(app)
        .post(`/api/stream/${streamId}/blob`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-type', 'multipart/form-data; boundary=XXX')
        .send(
          [
            '--XXX',
            `Content-Disposition: form-data; name="a"; ${nameThatTheDatabaseRefuses}`,
            '',
            'content',
            '--XXX',
            'Content-Disposition: form-data; name="b"; filename="b.bin"',
            '',
            'content',
            '--XXX--',
            ''
          ].join('\r\n')
        )

      expect(status).to.equal(201)
      expect(outcomes(body)).to.deep.equal([
        ['a', BlobUploadStatus.Error, 'The file could not be stored'],
        ['b', BlobUploadStatus.Completed, undefined]
      ])
    })

    it('answers when a file follows a bad part', async () => {
      const { client, server } = await startUpload(
        [
          'x=y',
          'not a header',
          '',
          '--XXX',
          'Content-Disposition: form-data; name="b"; filename="b"'
        ].join('\r\n')
      )
      const [answer] = (await once(client, 'data')) as [Buffer]
      client.destroy()
      server.close()

      expect(answer.toString()).to.match(/^HTTP\/1.1 400 /)
      await expectNothingStored()
    })

    it('survives a client that leaves while the database refuses the file', async () => {
      const { client, serverRequest, server } = await startUpload(
        nameThatTheDatabaseRefuses
      )
      await eventually(async () => {
        expect(serverRequest.readableDidRead).to.be.true
      })

      client.destroy()

      await eventually(async () => {
        expect(serverRequest.destroyed).to.be.true
      })
      server.close()
      await expectNothingStored()
    })

    it('keeps nothing when the client leaves during the upload', async () => {
      const { client, server } = await startUpload('filename="a.bin"')
      await eventually(async () => {
        const { Uploads } = await storage.client.send(
          new ListMultipartUploadsCommand({
            Bucket: storage.bucket,
            Prefix: getObjectKey(streamId, '')
          })
        )
        expect(Uploads).to.have.lengthOf(1)
      })

      client.destroy()

      await eventually(async () => {
        const { body } = await request(app)
          .get(`/api/stream/${streamId}/blobs`)
          .set('Authorization', `Bearer ${token}`)
        expect(body.blobs.map((b: BlobStorageItem) => b.uploadStatus)).to.deep.equal([
          BlobUploadStatus.Error
        ])
      })
      server.close()
      await expectNothingStored()
    })
  })

  it('Gets blob metadata', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(100, 'asdf'), 'dummy.blob')
    expect(response.status).to.equal(201)
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults

    const metadataResult = await request(app)
      .get(`/api/stream/${streamId}/blobs`)
      .set('Authorization', `Bearer ${token}`)
    expect(metadataResult.status).to.equal(200)
    expect(metadataResult.body.blobs).to.have.lengthOf(1)
    expect(metadataResult.body.blobs[0].id).to.equal(uploadResult.blobId)
  })

  it('finds blobs by a part of their file name, ignoring a second name', async () => {
    const streamId = await createStreamForTest(user)
    await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.from('a'), 'house.ifc')
      .attach('blob2', Buffer.from('b'), 'garden.ifc')

    for (const query of ['fileName=house', 'fileName=house&fileName=garden']) {
      const { body } = await request(app)
        .get(`/api/stream/${streamId}/blobs?${query}`)
        .set('Authorization', `Bearer ${token}`)
      expect(body.blobs.map((b: BlobStorageItem) => b.fileName)).to.deep.equal([
        'house.ifc'
      ])
    }
  })

  it('tells which blobs a project does not have', async () => {
    const streamId = await createStreamForTest(user)
    const diff = async (ids: object) =>
      await request(app)
        .post(`/api/stream/${streamId}/blob/diff`)
        .set('Authorization', `Bearer ${token}`)
        .send(ids)
    const { body } = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.from('a'), 'house.ifc')
    const { blobId } = body.uploadResults[0]

    const answer = await diff([blobId, 'unknown'])
    expect(answer.status).to.equal(200)
    expect(answer.body).to.deep.equal(['unknown'])
    expect((await diff({ blobId })).status).to.equal(400)
  })

  it('cannot delete all blobs at once', async () => {
    const streamId = await createStreamForTest(user)
    const { body } = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.from('a'), 'house.ifc')

    const { status } = await request(app)
      .delete(`/api/stream/${streamId}/blobs`)
      .set('Authorization', `Bearer ${token}`)
    expect(status).to.equal(501)

    const blob = await request(app)
      .get(`/api/stream/${streamId}/blob/${body.uploadResults[0].blobId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(blob.body.toString()).to.equal('a')
  })

  it('Deletes blob and object metadata', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(100, 'asdf'), 'dummy.blob')
    expect(response.status).to.equal(201)
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults

    const deleteResult = await request(app)
      .delete(`/api/stream/${streamId}/blob/${uploadResult.blobId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(deleteResult.status).to.equal(204)
    const blob = await request(app)
      .get(`/api/stream/${streamId}/blob/${uploadResult.blobId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(blob.status).to.equal(404)

    const metadataResult = await request(app)
      .get(`/api/stream/${streamId}/blobs`)
      .set('Authorization', `Bearer ${token}`)
    expect(metadataResult.status).to.equal(200)
    expect(metadataResult.body).to.deep.equal({ blobs: [], cursor: null })
  })

  it('Gets uploaded blob data', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(10, 'a'), 'dummy.blob')
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults

    const blob = await request(app)
      .get(`/api/stream/${streamId}/blob/${uploadResult.blobId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(blob.status).to.equal(200)
    expect(blob.headers['content-disposition']).to.equal(
      'attachment; filename="dummy.blob"'
    )
    expect(blob.body.toString()).to.equal('a'.repeat(10))
  })

  it('cannot get uploaded blob data to a non-public project without valid token', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(10, 'a'), 'dummy.blob')
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults

    const blob = await request(app)
      .get(`/api/stream/${streamId}/blob/${uploadResult.blobId}`)
      .set('Authorization', `Bearer ${cryptoRandomString({ length: 10 })}`)
    expect(blob.status).to.equal(403)
  })

  it('anonymously gets uploaded blob data for a public project', async () => {
    const streamId = await createStreamForTest(user, true)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .attach('blob1', Buffer.alloc(10, 'a'), 'dummy.blob')
    expect(response.body.uploadResults).to.have.lengthOf(1)
    const [uploadResult] = response.body.uploadResults

    const blob = await request(app).get(
      `/api/stream/${streamId}/blob/${uploadResult.blobId}`
    )
    expect(blob.status).to.equal(200)
    expect(blob.headers['content-disposition']).to.equal(
      'attachment; filename="dummy.blob"'
    )
    expect(blob.body.toString()).to.equal('a'.repeat(10))
  })

  const waysToBreakOff: Record<string, (url: URL) => Promise<unknown>> = {
    'during the download': async (url) => (await fetch(url)).body!.cancel(),
    'before the store answers': async ({ hostname, port, pathname }) => {
      const socket = connect(Number(port), hostname)
      socket.write(`GET ${pathname} HTTP/1.1\r\nHost: ${hostname}\r\n\r\n`, () =>
        socket.destroy()
      )
      await once(socket, 'close')
    }
  }
  Object.entries(waysToBreakOff).forEach(([moment, breakOff]) =>
    it(`survives more downloads broken off ${moment} than the store client has connections`, async () => {
      const size = 20_000_000 // more than fits in the buffers between the store and the client
      const streamId = await createStreamForTest(user, true)
      const { body } = await request(app)
        .post(`/api/stream/${streamId}/blob`)
        .set('Authorization', `Bearer ${token}`)
        .attach('blob1', Buffer.alloc(size), 'dummy.blob')
      const server = createServer(app).listen(0)
      try {
        const url = new URL(
          `/api/stream/${streamId}/blob/${body.uploadResults[0].blobId}`,
          `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        )
        for (let i = 0; i <= storeConnections; i++) await breakOff(url)
        expect((await (await fetch(url)).arrayBuffer()).byteLength).to.equal(size)
      } finally {
        server.close()
      }
    })
  )

  it('Returns 400 for bad form data', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-type', 'multipart/form-data; boundary=XXX')
      // sending an unfinished part
      .send('--XXX\r\nCon')

    expect(response.status).to.equal(400)
  })

  it('Returns 400 for missing content-type', async () => {
    const streamId = await createStreamForTest(user)
    const response = await request(app)
      .post(`/api/stream/${streamId}/blob`)
      .set('Authorization', `Bearer ${token}`)
    // .set('Content-type', 'multipart/form-data; boundary=XXX') // purposefully missing content-type header

    expect(response.status).to.equal(400)
  })
})
