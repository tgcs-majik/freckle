import { corsMiddlewareFactory } from '@/modules/core/configs/cors'

import { SpeckleObjectsStream } from '@/modules/core/rest/speckleObjectsStream'
import { sendObjects } from '@/modules/core/rest/sendObjects'
import {
  getFormattedObjectFactory,
  getObjectChildrenStreamFactory
} from '@/modules/core/repositories/objects'
import { db } from '@/db/knex'
import { validatePermissionsReadStreamFactory } from '@/modules/core/services/streams/auth'
import { getStreamFactory } from '@/modules/core/repositories/streams'
import { validateScopes, authorizeResolver } from '@/modules/shared'
import type express from 'express'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'

export default (app: express.Express) => {
  const validatePermissionsReadStream = validatePermissionsReadStreamFactory({
    getStream: getStreamFactory({ db }),
    validateScopes,
    authorizeResolver
  })

  app.options('/objects/:streamId/:objectId', corsMiddlewareFactory())

  app.get('/objects/:streamId/:objectId', corsMiddlewareFactory(), async (req, res) => {
    const boundLogger = req.log.child({
      requestId: req.id,
      userId: req.context.userId || '-',
      streamId: req.params.streamId,
      objectId: req.params.objectId
    })
    const hasStreamAccess = await validatePermissionsReadStream(
      req.params.streamId,
      req
    )
    if (!hasStreamAccess.result) {
      return res.status(hasStreamAccess.status).end()
    }
    const projectDb = await getProjectDbClient({ projectId: req.params.streamId })
    const getObject = getFormattedObjectFactory({ db: projectDb })
    const getObjectChildrenStream = getObjectChildrenStreamFactory({ db: projectDb })

    // Populate first object (the "commit")
    const obj = await getObject({
      streamId: req.params.streamId,
      objectId: req.params.objectId
    })

    if (!obj) {
      return res.status(404).send('Failed to find object.')
    }

    const simpleText = req.headers.accept === 'text/plain'

    sendObjects({
      parts: [
        () => [obj],
        () =>
          getObjectChildrenStream({
            streamId: req.params.streamId,
            objectId: req.params.objectId
          })
      ],
      format: new SpeckleObjectsStream(simpleText),
      contentType: simpleText ? 'text/plain; charset=UTF-8' : 'application/json',
      res,
      log: boundLogger
    })
  })

  app.options('/objects/:streamId/:objectId/single', corsMiddlewareFactory())
  app.get(
    '/objects/:streamId/:objectId/single',
    corsMiddlewareFactory(),
    async (req, res) => {
      const boundLogger = req.log.child({
        requestId: req.id,
        userId: req.context.userId || '-',
        streamId: req.params.streamId,
        objectId: req.params.objectId
      })
      const hasStreamAccess = await validatePermissionsReadStream(
        req.params.streamId,
        req
      )
      if (!hasStreamAccess.result) {
        return res.status(hasStreamAccess.status).end()
      }

      const projectDb = await getProjectDbClient({ projectId: req.params.streamId })
      const getObject = getFormattedObjectFactory({ db: projectDb })

      const obj = await getObject({
        streamId: req.params.streamId,
        objectId: req.params.objectId
      })

      if (!obj) {
        boundLogger.warn('Failed to find object.')
        return res.status(404).send('Failed to find object.')
      }

      boundLogger.info('Downloaded single object.')

      res.send(obj.data)
    }
  )
}
