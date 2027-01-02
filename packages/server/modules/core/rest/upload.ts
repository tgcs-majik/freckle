import { promisify } from 'node:util'
import { gunzip as gunzipCallback } from 'node:zlib'
import { corsMiddlewareFactory } from '@/modules/core/configs/cors'
import Busboy from 'busboy'
import { maximumObjectUploadFileSizeMb } from '@/modules/shared/helpers/envHelper'
import { ObjectHandlingError } from '@/modules/core/errors/object'
import { toMegabytesWith1DecimalPlace } from '@/modules/core/utils/formatting'
import type { Router } from 'express'
import { createObjectsBatchedAndNoClosuresFactory } from '@/modules/core/services/objects/management'
import { storeObjectsIfNotFoundFactory } from '@/modules/core/repositories/objects'
import { validatePermissionsWriteStreamFactory } from '@/modules/core/services/streams/auth'
import { authorizeResolver, validateScopes } from '@/modules/shared'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import type { ExecuteHooks } from '@/modules/core/hooks'
import { logWithErr } from '@/observability/utils/logLevels'

const gunzip = promisify(gunzipCallback)

const gzipType = 'application/gzip'
const acceptedTypes = [
  gzipType,
  'text/plain',
  'application/json',
  'application/octet-stream'
]

export default (app: Router, { executeHooks }: { executeHooks: ExecuteHooks }) => {
  const maxFileSize = maximumObjectUploadFileSizeMb() * 1024 * 1024

  const validatePermissionsWriteStream = validatePermissionsWriteStreamFactory({
    validateScopes,
    authorizeResolver
  })

  app.options('/objects/:streamId', corsMiddlewareFactory())

  app.post('/objects/:streamId', corsMiddlewareFactory(), async (req, res) => {
    const { streamId } = req.params
    req.log = req.log.child({
      userId: req.context.userId || '-',
      streamId
    })

    const start = Date.now()

    const hasStreamAccess = await validatePermissionsWriteStream(streamId, req)
    if (!hasStreamAccess.result) {
      return res.status(hasStreamAccess.status).end()
    }

    await executeHooks('onCreateObjectRequest', { projectId: streamId })

    const projectDb = await getProjectDbClient({ projectId: streamId })

    const objectInsertionService = createObjectsBatchedAndNoClosuresFactory({
      storeObjectsIfNotFoundFactory: storeObjectsIfNotFoundFactory({
        db: projectDb
      })
    })

    let busboy
    try {
      busboy = Busboy({
        headers: req.headers,
        // A file is cut off when it reaches the limit, and one of exactly the maximum is fine
        limits: { fileSize: maxFileSize + 1 }
      })
    } catch (e) {
      req.log.info(
        { err: e },
        'Failed to parse request headers and body content as valid multipart/form-data.'
      )
      return res
        .status(400)
        .send(
          'Failed to parse request headers and body content as valid multipart/form-data.'
        )
    }

    let totalObjectsProcessed = 0
    let requestDropped = false

    const getLogMetadata = () => ({
      totalObjectsProcessed,
      elapsedTimeMs: Date.now() - start,
      crtMemUsageMB: process.memoryUsage().heapUsed / 1024 / 1024
    })

    /** Answers with the first error. Whatever comes after it is ignored */
    const dropRequest = (status: number, message: string, err?: unknown) => {
      if (requestDropped) return
      requestDropped = true
      req.log.info(
        { ...getLogMetadata(), err, reason: message },
        'Upload error: {reason} Error occurred after {elapsedTimeMs}ms. Objects processed before error: {totalObjectsProcessed}.'
      )
      res.status(status).send(message)
    }
    const dropTooLarge = () =>
      dropRequest(413, `File size too large (> ${maxFileSize} bytes).`)

    const processBatch = async (file: Buffer, mimeType: string) => {
      const batchStartTime = Date.now()

      let content = file
      if (mimeType === gzipType) {
        try {
          content = await gunzip(file, { maxOutputLength: maxFileSize })
        } catch (e) {
          if (e instanceof RangeError) return dropTooLarge()
          return dropRequest(400, 'Failed to parse data. Batch is not valid gzip.', e)
        }
      }

      let objects
      try {
        objects = JSON.parse(content.toString())
      } catch (e) {
        return dropRequest(400, 'Failed to parse data. Batch is not in JSON format.', e)
      }
      if (!Array.isArray(objects)) {
        return dropRequest(
          400,
          'Failed to parse data. Batch is expected to be wrapped in a JSON array.'
        )
      }

      try {
        await objectInsertionService({ streamId, objects, logger: req.log })
      } catch (e) {
        logWithErr(
          req.log,
          e,
          { ...getLogMetadata(), objectCount: objects.length },
          'Upload error when inserting {objectCount} objects into the database.'
        )
        const reason =
          e instanceof ObjectHandlingError
            ? e.message
            : 'Check server logs for details.'
        return dropRequest(400, `Error inserting object in the database. ${reason}`)
      }

      totalObjectsProcessed += objects.length
      req.log.info(
        {
          ...getLogMetadata(),
          objectCount: objects.length,
          batchElapsedTimeMs: Date.now() - batchStartTime,
          uploadedSizeMB: toMegabytesWith1DecimalPlace(content.length)
        },
        'Uploaded batch of {objectCount} objects in {batchElapsedTimeMs}ms. Total objects processed so far: {totalObjectsProcessed} in a total of {elapsedTimeMs}ms.'
      )
    }

    // The batches are stored one after the other
    let batches = Promise.resolve()

    busboy.on('file', (_name, file, { mimeType }) => {
      if (!acceptedTypes.includes(mimeType)) {
        dropRequest(
          400,
          'Invalid ContentType header. This route only accepts "application/gzip", "text/plain" or "application/json".'
        )
      }

      const chunks: Buffer[] = []
      file.on('data', (chunk: Buffer) => {
        if (!requestDropped) chunks.push(chunk)
      })
      file.on('limit', dropTooLarge)
      // An upload that ends within a file is an error of both, and busboy answers it
      file.on('error', () => {})
      file.on('end', () => {
        batches = batches.then(async () => {
          if (!requestDropped) await processBatch(Buffer.concat(chunks), mimeType)
        })
      })
    })

    busboy.on('finish', async () => {
      await batches
      if (requestDropped) return

      req.log.info(
        getLogMetadata(),
        'Upload finished: {totalObjectsProcessed} objects processed in {elapsedTimeMs}ms'
      )
      res.status(201).end()
    })

    busboy.on('error', (e) => {
      dropRequest(
        400,
        '{"error": "Upload request error. The server logs have more details."}',
        e
      )
    })

    req.pipe(busboy)
  })
}
