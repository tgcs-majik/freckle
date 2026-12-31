import { corsMiddlewareFactory } from '@/modules/core/configs/cors'
import type { Application } from 'express'
import {
  objectDataTransformFactory,
  SpeckleObjectsStream
} from '@/modules/core/rest/speckleObjectsStream'
import { sendObjects } from '@/modules/core/rest/sendObjects'
import {
  getObjectsStreamFactory,
  getProjectObjectStreamFactory
} from '@/modules/core/repositories/objects'
import { db } from '@/db/knex'
import { validatePermissionsReadStreamFactory } from '@/modules/core/services/streams/auth'
import { getStreamFactory } from '@/modules/core/repositories/streams'
import { authorizeResolver, validateScopes } from '@/modules/shared'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { UserInputError } from '@/modules/core/errors/userinput'
import { ensureError } from '@speckle/shared'
import { validateRequest } from 'zod-express'
import { z } from 'zod'
import { authMiddlewareCreator } from '@/modules/shared/middleware'
import {
  allowAnonymousUsersOnPublicStreams,
  allowForRegisteredUsersOnPublicStreamsEvenWithoutRole,
  streamReadPermissionsPipelineFactory
} from '@/modules/shared/authz'
import { chunk, isArray, isString } from 'lodash-es'

const maxBatchSize = 1000

// Not z.string().array(), because that makes an error for each bad item, and a request can have
// millions of them
const stringList = z.custom<string[]>(
  (value) => isArray(value) && value.every(isString),
  'Not a list of strings'
)
const filledStringList = stringList.refine(
  (list) => list.length > 0,
  'The list is empty'
)

export default (app: Application) => {
  const validatePermissionsReadStream = validatePermissionsReadStreamFactory({
    getStream: getStreamFactory({ db }),
    validateScopes,
    authorizeResolver
  })

  app.options('/api/getobjects/:streamId', corsMiddlewareFactory())

  app.post('/api/getobjects/:streamId', corsMiddlewareFactory(), async (req, res) => {
    req.log = req.log.child({
      userId: req.context.userId || '-',
      streamId: req.params.streamId
    })

    const hasStreamAccess = await validatePermissionsReadStream(
      req.params.streamId,
      req
    )
    if (!hasStreamAccess.result) {
      return res.status(hasStreamAccess.status).end()
    }

    const projectDb = await getProjectDbClient({ projectId: req.params.streamId })
    const getObjectsStream = getObjectsStreamFactory({ db: projectDb })
    let childrenList: string[]
    try {
      childrenList = stringList.parse(JSON.parse(req.body.objects))
    } catch (err) {
      throw new UserInputError(
        'Invalid body. Please provide a JSON object containing the property "objects" of type string. The value must be a JSON string representation of an array of object IDs.',
        ensureError(err, 'Unknown JSON parsing issue')
      )
    }
    const simpleText = req.headers.accept === 'text/plain'

    sendObjects({
      parts: chunk(childrenList, maxBatchSize).map(
        (objectIds) => () =>
          getObjectsStream({ streamId: req.params.streamId, objectIds })
      ),
      format: new SpeckleObjectsStream(simpleText),
      contentType: simpleText ? 'text/plain; charset=UTF-8' : 'application/json',
      res,
      log: req.log.child({ childCount: childrenList.length })
    })
  })

  const reqBody = z
    .object({
      objectIds: filledStringList,
      attributeMask: z
        .union([
          // using strict objects here, to make the two types exclusive
          z.object({ include: filledStringList }).strict(),
          z.object({ exclude: filledStringList }).strict()
        ])
        .optional()
    })
    .strict()

  app.options('/api/v2/projects/:streamId/object-stream', corsMiddlewareFactory())
  app.post(
    '/api/v2/projects/:streamId/object-stream',
    corsMiddlewareFactory(),
    authMiddlewareCreator([
      ...streamReadPermissionsPipelineFactory({
        getStream: getStreamFactory({ db })
      }),
      allowForRegisteredUsersOnPublicStreamsEvenWithoutRole,
      allowAnonymousUsersOnPublicStreams
    ]),
    validateRequest({
      body: reqBody
    }),
    async ({ body: { objectIds, attributeMask }, params: { streamId }, log }, res) => {
      const projectId = streamId
      const projectDb = await getProjectDbClient({ projectId })

      const streamObjectsFromDb = getProjectObjectStreamFactory({ db: projectDb })

      sendObjects({
        parts: chunk(objectIds, maxBatchSize).map(
          (batch) => () => streamObjectsFromDb({ projectId, objectIds: batch })
        ),
        format: objectDataTransformFactory({ attributeMask }),
        contentType: 'text/plain; charset=UTF-8',
        res,
        log: log.child({ childCount: objectIds.length })
      })
    }
  )
}
