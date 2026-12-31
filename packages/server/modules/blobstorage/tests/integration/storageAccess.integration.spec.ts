import type { ObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import {
  getMainObjectStorage,
  getObjectStorage,
  getSignedUrlFactory
} from '@/modules/blobstorage/clients/objectStorage'
import {
  deleteObjectFactory,
  ensureStorageAccessFactory
} from '@/modules/blobstorage/repositories/blobs'
import {
  DeleteBucketCommand,
  GetBucketCorsCommand,
  HeadBucketCommand,
  PutBucketCorsCommand
} from '@aws-sdk/client-s3'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'

const objectKey = 'uploaded-by-a-browser'

describe('Storage access integration @blobstorage', () => {
  let storage: ObjectStorage

  beforeEach(() => {
    storage = getObjectStorage({
      ...getMainObjectStorage().params,
      bucket: `test-${cryptoRandomString({ length: 20 })}`
    })
  })

  afterEach(async () => {
    await deleteObjectFactory({ storage })({ objectKey })
    await storage.client.send(new DeleteBucketCommand({ Bucket: storage.bucket }))
  })

  it('creates a bucket that a browser can upload to, and read the ETag from', async () => {
    await ensureStorageAccessFactory({ storage })({ createBucketIfNotExists: true })

    const url = await getSignedUrlFactory({ objectStorage: storage })({
      objectKey,
      urlExpiryDurationSeconds: 60
    })
    const upload = await fetch(url, {
      method: 'PUT',
      headers: { Origin: 'https://web-app.example.org' },
      body: 'content'
    })
    expect(upload.ok).to.be.true
    expect(upload.headers.get('Access-Control-Allow-Origin')).to.equal('*')
    expect(upload.headers.get('Access-Control-Expose-Headers')).to.equal('ETag')
    expect(upload.headers.get('ETag')).to.be.ok

    // Garage answers every preflight request with "yes", so only the rule itself shows
    // whether a browser may send the Content-Type
    const { CORSRules } = await storage.client.send(
      new GetBucketCorsCommand({ Bucket: storage.bucket })
    )
    expect(CORSRules?.map((rule) => rule.AllowedHeaders)).to.deep.equal([['*']])
  })

  it('accepts a store that has no CORS rules', async () => {
    const { client } = storage
    const send = client.send.bind(client)
    client.send = (async (command: Parameters<typeof send>[0]) => {
      if (command instanceof PutBucketCorsCommand) throw new Error('NotImplemented')
      return await send(command)
    }) as typeof client.send

    await ensureStorageAccessFactory({ storage })({ createBucketIfNotExists: true })

    await client.send(new HeadBucketCommand({ Bucket: storage.bucket }))
  })
})
