import type { ObjectStorage } from '@/modules/blobstorage/clients/objectStorage'
import type {
  DeleteObject,
  EnsureStorageAccess,
  GetObjectStream,
  StoreFileStream
} from '@/modules/blobstorage/domain/storageOperations'
import {
  BadRequestError,
  EnvironmentResourceError,
  NotFoundError
} from '@/modules/shared/errors'
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NoSuchKey,
  PutBucketCorsCommand
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { moduleLogger } from '@/observability/logging'
import { ensureError } from '@speckle/shared'
import type stream from 'stream'

export const getObjectStreamFactory =
  (deps: { storage: ObjectStorage }): GetObjectStream =>
  async ({ objectKey }) => {
    const { client, bucket: Bucket } = deps.storage
    try {
      const { Body } = await client.send(
        new GetObjectCommand({ Bucket, Key: objectKey })
      )
      // Apparently not always stream.Readable according to types, but in practice it always is
      return Body as stream.Readable
    } catch (err) {
      if (err instanceof NoSuchKey) throw new NotFoundError(err.message)
      throw err
    }
  }

export const storeFileStreamFactory =
  (deps: { storage: ObjectStorage }): StoreFileStream =>
  async ({ objectKey, fileStream }) => {
    const {
      storage: { client, bucket: Bucket }
    } = deps

    const upload = new Upload({
      client,
      params: { Bucket, Key: objectKey, Body: fileStream },
      tags: [
        /*...*/
      ], // optional tags
      queueSize: 4, // optional concurrency configuration
      partSize: 1024 * 1024 * 5, // optional size of each part, in bytes, at least 5MB
      leavePartsOnError: false // optional manually handle dropped parts
    })

    const data = await upload.done()
    // the ETag is a hash of the object. Could be used to dedupe stuff...

    if (!data || !('ETag' in data) || !data.ETag) {
      throw new BadRequestError('No ETag in response')
    }

    const fileHash = data.ETag.replaceAll('"', '')
    return { fileHash }
  }

export const deleteObjectFactory =
  (deps: { storage: ObjectStorage }): DeleteObject =>
  async ({ objectKey }) => {
    const { client, bucket: Bucket } = deps.storage
    await client.send(new DeleteObjectCommand({ Bucket, Key: objectKey }))
  }

// No idea what the actual error type is, too difficult to figure out
type EnsureStorageAccessError = Error & {
  statusCode?: number
  $metadata?: { httpStatusCode?: number }
}

const isExpectedEnsureStorageAccessError = (
  err: unknown
): err is EnsureStorageAccessError =>
  err instanceof Error && ('statusCode' in err || '$metadata' in err)

/**
 * The web app uploads files straight to the bucket with presigned URLs, and reads the ETag
 * from the response. The signature in the URL is what protects the bucket, so any origin may
 * use one.
 */
const allowBrowserUploads = async ({ client, bucket }: ObjectStorage) => {
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: ['*'],
              AllowedMethods: ['PUT'],
              AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag']
            }
          ]
        }
      })
    )
  } catch (err) {
    // Not every store has CORS rules: MinIO allows every origin and refuses this command
    moduleLogger.warn(
      { err, bucket },
      "Could not set the CORS rule of the new S3 bucket '{bucket}'. Unless the store allows browser uploads by default, set a rule that allows PUT and exposes ETag."
    )
  }
}

export const ensureStorageAccessFactory =
  (deps: { storage: ObjectStorage }): EnsureStorageAccess =>
  async ({ createBucketIfNotExists }) => {
    const { client, bucket: Bucket } = deps.storage
    try {
      await client.send(new HeadBucketCommand({ Bucket }))
      return
    } catch (err) {
      if (
        isExpectedEnsureStorageAccessError(err) &&
        (err.statusCode === 403 || err['$metadata']?.httpStatusCode === 403)
      ) {
        throw new EnvironmentResourceError("Access denied to S3 bucket '{bucket}'", {
          cause: err,
          info: { bucket: Bucket }
        })
      }
      if (createBucketIfNotExists) {
        try {
          await client.send(new CreateBucketCommand({ Bucket }))
        } catch (err) {
          throw new EnvironmentResourceError(
            "Can't open S3 bucket '{bucket}', and have failed to create it.",
            {
              cause: ensureError(err),
              info: { bucket: Bucket }
            }
          )
        }
        await allowBrowserUploads(deps.storage)
      } else {
        throw new EnvironmentResourceError(
          "Can't open S3 bucket '{bucket}', and the Speckle server configuration has disabled creation of the bucket.",
          {
            cause: ensureError(err),
            info: { bucket: Bucket }
          }
        )
      }
    }
  }
