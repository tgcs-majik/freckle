import type { ObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import {
  getMainObjectStorage,
  getObjectStorage
} from '@/modules/blobstorage/clients/objectStorage'
import {
  ensureStorageAccessFactory,
  storeFileStreamFactory
} from '@/modules/blobstorage/repositories/blobs'
import { BadRequestError, EnvironmentResourceError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import { HeadBucketCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { Readable } from 'stream'

describe('Object store that refuses @blobstorage', () => {
  const { params } = getMainObjectStorage()

  const expectRefusal = async (
    storage: ObjectStorage,
    createBucketIfNotExists: boolean,
    message: string
  ) => {
    const error = await expectToThrow(() =>
      ensureStorageAccessFactory({ storage })({ createBucketIfNotExists })
    )
    expect(error).to.be.instanceOf(EnvironmentResourceError)
    expect(error.message).to.include(message)
  }

  it('tells that the keys do not open the bucket', async () => {
    const storage = getObjectStorage({
      ...params,
      credentials: { ...params.credentials, secretAccessKey: 'wrong' }
    })
    // Even if it may make buckets: the bucket may well be there
    await expectRefusal(storage, true, 'Access denied to S3 bucket')
  })

  it('makes no bucket if it may not', async () => {
    const storage = getObjectStorage({
      ...params,
      bucket: `test-${cryptoRandomString({ length: 20 })}`
    })
    await expectRefusal(storage, false, 'has disabled creation of the bucket')

    const error = await expectToThrow(() =>
      storage.client.send(new HeadBucketCommand({ Bucket: storage.bucket }))
    )
    expect(error.name).to.equal('NotFound')
  })

  it('tells that the bucket cannot be made', async () => {
    const storage = getObjectStorage({ ...params, bucket: 'No valid name' })
    await expectRefusal(storage, true, 'have failed to create it')
  })

  it('a file without a hash in the answer is not taken as saved', async () => {
    const storage = getObjectStorage(params)
    const send = storage.client.send.bind(storage.client)
    storage.client.send = (async (command: Parameters<typeof send>[0]) =>
      command instanceof PutObjectCommand
        ? {}
        : await send(command)) as typeof storage.client.send

    const error = await expectToThrow(() =>
      storeFileStreamFactory({ storage })({
        objectKey: cryptoRandomString({ length: 20 }),
        fileStream: Readable.from(['content'])
      })
    )
    expect(error).to.be.instanceOf(BadRequestError)
    expect(error.message).to.include('No ETag in response')
  })
})
