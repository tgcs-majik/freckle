import type { ObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import {
  getMainObjectStorage,
  getObjectStorage
} from '@/modules/blobstorage/clients/objectStorage'
import {
  deleteObjectFactory,
  ensureStorageAccessFactory,
  getObjectStreamFactory,
  storeFileStreamFactory
} from '@/modules/blobstorage/repositories/blobs'
import { NotFoundError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import { ListMultipartUploadsCommand } from '@aws-sdk/client-s3'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { Readable } from 'stream'
import { buffer } from 'stream/consumers'

const MB = 1024 * 1024

/** 12 MB in 1 MB pieces that all differ: enough for three parts of an upload */
const pieces = Array.from({ length: 12 }, (_, i) => Buffer.alloc(MB, i + 1))

describe('Blobs in the object store @blobstorage', () => {
  let storage: ObjectStorage
  let objectKey: string

  const unfinishedUploads = async () => {
    const { Uploads } = await storage.client.send(
      new ListMultipartUploadsCommand({ Bucket: storage.bucket, Prefix: objectKey })
    )
    return Uploads ?? []
  }

  before(async () => {
    await ensureStorageAccessFactory({ storage: getMainObjectStorage() })({
      createBucketIfNotExists: true
    })
  })

  beforeEach(() => {
    // a client of its own, so that a test can make it fail
    storage = getObjectStorage(getMainObjectStorage().params)
    objectKey = `blobs/${cryptoRandomString({ length: 10 })}`
  })

  afterEach(async () => {
    await deleteObjectFactory({ storage })({ objectKey })
    storage.client.destroy()
  })

  it('stores a file that needs several parts', async () => {
    const { fileHash } = await storeFileStreamFactory({ storage })({
      objectKey,
      fileStream: Readable.from(pieces)
    })

    const stored = await buffer(
      await getObjectStreamFactory({ storage })({ objectKey })
    )
    expect(stored.equals(Buffer.concat(pieces))).to.be.true
    expect(fileHash).to.match(/^[0-9a-f]{32}-3$/)
    expect(await unfinishedUploads()).to.be.empty
  })

  it('fails, and keeps nothing, when the store refuses a part', async () => {
    storage.client.middlewareStack.add(
      (next) => async (args) => {
        if ('PartNumber' in args.input && args.input.PartNumber === 2)
          throw new Error('part refused')
        return next(args)
      },
      { step: 'initialize' }
    )

    const e = await expectToThrow(() =>
      storeFileStreamFactory({ storage })({
        objectKey,
        fileStream: Readable.from(pieces)
      })
    )

    expect(e.message).to.equal('part refused')
    expect(await unfinishedUploads()).to.be.empty
  })

  it('fails, and keeps nothing, when the file breaks off', async () => {
    const e = await expectToThrow(() =>
      storeFileStreamFactory({ storage })({
        objectKey,
        fileStream: Readable.from(
          (async function* () {
            yield* pieces
            throw new Error('client left')
          })()
        )
      })
    )

    expect(e.message).to.equal('client left')
    expect(await unfinishedUploads()).to.be.empty
  })

  it('says that a missing file is not found', async () => {
    const e = await expectToThrow(() =>
      getObjectStreamFactory({ storage })({ objectKey })
    )
    expect(e).to.be.instanceOf(NotFoundError)
  })

  it('passes on any other error of the store', async () => {
    const e = await expectToThrow(() =>
      getObjectStreamFactory({ storage: { ...storage, bucket: 'no-such-bucket' } })({
        objectKey
      })
    )
    expect(e.name).to.equal('NoSuchBucket')
  })

  it('deletes a file, and does not mind when it is already gone', async () => {
    await storeFileStreamFactory({ storage })({
      objectKey,
      fileStream: Buffer.from('x')
    })

    await deleteObjectFactory({ storage })({ objectKey })
    await deleteObjectFactory({ storage })({ objectKey })

    const e = await expectToThrow(() =>
      getObjectStreamFactory({ storage })({ objectKey })
    )
    expect(e).to.be.instanceOf(NotFoundError)
  })
})
