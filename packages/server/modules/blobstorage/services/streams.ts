import crs from 'crypto-random-string'
import {
  upsertBlobFactory,
  updateBlobFactory,
  getBlobMetadataFactory
} from '@/modules/blobstorage/repositories'
import {
  uploadFileStreamFactory,
  markUploadSuccessFactory,
  markUploadErrorFactory,
  markUploadOverFileSizeLimitFactory
} from '@/modules/blobstorage/services/management'
import {
  deleteObjectFactory,
  storeFileStreamFactory
} from '@/modules/blobstorage/repositories/blobs'
import { getBlobMetadataFromStorage } from '@/modules/blobstorage/clients/objectStorage'
import { ensureError } from '@speckle/shared'
import { BlobUploadStatus } from '@speckle/shared/blobs'
import { getProjectObjectStorage } from '@/modules/multiregion/utils/blobStorageSelector'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import type { Logger } from '@/observability/logging'
import { finished, PassThrough, type Readable } from 'stream'
import { noop } from 'lodash-es'
import type { UploadResult, ProcessingResult } from '@/modules/blobstorage/domain/types'
import { createBusboy } from '@/modules/blobstorage/rest/busboy'
import type { Request } from 'express'

type NewFileStreamProcessor = (params: {
  req: Request
  streamId: string
  userId: string
  onFinishAllFileUploads: (results: Array<UploadResult>) => Promise<void>
  onError: (err: unknown) => void
  logger: Logger
}) => Promise<void>

/**
 * Stores every file of a multipart/form-data request
 */
export const processNewFileStreamFactory = (): NewFileStreamProcessor => {
  return async (params) => {
    const { req, streamId, userId, onFinishAllFileUploads, onError, logger } = params
    const busboy = createBusboy(req)

    const [projectDb, projectStorage] = await Promise.all([
      getProjectDbClient({ projectId: streamId }),
      getProjectObjectStorage({ projectId: streamId })
    ])

    const storeFileStream = storeFileStreamFactory({ storage: projectStorage.private })
    const updateBlob = updateBlobFactory({ db: projectDb })
    const getBlobMetadata = getBlobMetadataFactory({ db: projectDb })

    const uploadFileStream = uploadFileStreamFactory({
      storeFileStream,
      upsertBlob: upsertBlobFactory({ db: projectDb }),
      updateBlob
    })

    const markUploadSuccess = markUploadSuccessFactory({
      getBlobMetadata,
      updateBlob
    })
    const markUploadError = markUploadErrorFactory({ getBlobMetadata, updateBlob })
    const markUploadOverFileSizeLimit = markUploadOverFileSizeLimitFactory({
      getBlobMetadata,
      updateBlob
    })

    const getStoredMetadata = getBlobMetadataFromStorage({
      objectStorage: projectStorage.private
    })
    const deleteObject = deleteObjectFactory({ storage: projectStorage.private })

    const registerFailure = async (blobId: string, uploadError: string) => {
      try {
        await markUploadError(deleteObject, streamId, blobId, uploadError)
      } catch (err) {
        // for example because the database refused the file in the first place
        logger.error({ err, blobId }, 'Could not register that an upload failed.')
      }
    }

    const storeFile = async (
      file: Readable & { truncated?: boolean },
      fileName: string
    ): Promise<ProcessingResult> => {
      const blobId = crs({ length: 10 })
      const fileType = fileName?.split('.')?.pop()?.toLowerCase().trim()

      // The store gets a stream of its own, because it destroys it when it fails. Busboy only
      // goes on to the next file, and to the end of the request, when it can read all of this one.
      const fileStream = file.pipe(new PassThrough())
      file.on('error', (err) => fileStream.destroy(err))
      fileStream.on('error', noop) // uploadFileStream() fails with the same error

      try {
        await uploadFileStream(
          { streamId, userId },
          { blobId, fileName, fileType, fileStream }
        )
        return file.truncated
          ? await markUploadOverFileSizeLimit(deleteObject, streamId, blobId)
          : await markUploadSuccess(getStoredMetadata, streamId, blobId)
      } catch (err) {
        // when the file itself breaks off, the client left or sent a bad request
        logger[file.errored ? 'info' : 'error'](
          { err, blobId, fileName, fileType },
          'Could not store a file.'
        )
        file.unpipe(fileStream).resume()
        const uploadError = 'The file could not be stored'
        await registerFailure(blobId, uploadError)
        return {
          blobId,
          fileName,
          fileSize: null,
          uploadStatus: BlobUploadStatus.Error,
          uploadError
        }
      }
    }

    const uploads: Promise<UploadResult>[] = []
    busboy.on('file', (formKey, file, { filename }) => {
      uploads.push(storeFile(file, filename).then((result) => ({ ...result, formKey })))
    })

    try {
      await new Promise((resolve, reject) => {
        busboy.on('finish', resolve)
        busboy.on('error', reject)
        // pipe() does not tell busboy that the client has left
        finished(req, (err) => {
          if (err) busboy.destroy(err)
        })
        req.pipe(busboy)
      })
    } catch (err) {
      logger.info({ err }, 'Upload request error.')
      // after a bad part it can still have started on the next file, which now never ends
      busboy.destroy()
      //delete all started uploads
      const { message } = ensureError(err, 'Unknown error while uploading blob')
      await Promise.all(
        uploads.map(async (upload) => registerFailure((await upload).blobId, message))
      )
      onError(err)
      return
    }

    await onFinishAllFileUploads(await Promise.all(uploads))
  }
}
