import type { Logger } from '@/observability/logging'
import type { Response } from 'express'
import type { MaybeAsync } from '@speckle/shared'
import { PassThrough, pipeline, type Transform } from 'stream'
import zlib from 'zlib'

/**
 * Sends objects from the database to the client. When the client goes away or the database
 * fails, everything is closed, so that the database connection is free again.
 */
export const sendObjects = (params: {
  /** Each part starts when the one before it has been sent */
  parts: Array<() => MaybeAsync<Iterable<unknown> | AsyncIterable<unknown>>>
  format: Transform
  contentType: string
  res: Response
  log: Logger
}) => {
  const { parts, format, contentType, res, log } = params
  // The client is already gone, so pipeline() would throw
  if (res.destroyed) return

  res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Type': contentType })

  const gzipStream = zlib.createGzip()
  pipeline(
    async function* () {
      for (const getObjects of parts) {
        // Without objects to send, this is the only place that notices that the client left
        if (res.destroyed) return
        yield* await getObjects()
      }
    },
    format,
    gzipStream,
    new PassThrough({ highWaterMark: 16384 * 31 }),
    res,
    (err) => {
      if (err?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
        log.info({ err }, 'Client closed connection early')
      } else if (err) {
        log.error({ err }, 'Error streaming objects')
      } else {
        log.info(
          { mbWritten: gzipStream.bytesWritten / 1_000_000 },
          'Streamed objects (size: {mbWritten} MB)'
        )
      }
    }
  )
}
