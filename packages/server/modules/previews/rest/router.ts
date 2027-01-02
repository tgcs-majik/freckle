import type { Response } from 'express'
import { Router } from 'express'
import cors from 'cors'

import { validateScopes, authorizeResolver } from '@/modules/shared'

import { makeOgImage } from '@/modules/previews/ogImage'

import { db } from '@/db/knex'
import {
  getObjectPreviewBufferOrFilepathFactory,
  sendObjectPreviewFactory,
  checkStreamPermissionsFactory
} from '@/modules/previews/services/management'
import {
  getObjectPreviewInfoFactory,
  getPreviewImageFactory,
  storeObjectPreviewFactory
} from '@/modules/previews/repository/previews'
import {
  getCommitFactory,
  getPaginatedBranchCommitsItemsFactory,
  legacyGetPaginatedStreamCommitsPageFactory
} from '@/modules/core/repositories/commits'
import {
  getStreamCollaboratorsFactory,
  getStreamFactory
} from '@/modules/core/repositories/streams'
import { getStreamBranchByNameFactory } from '@/modules/core/repositories/branches'
import { getFormattedObjectFactory } from '@/modules/core/repositories/objects'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { createObjectPreviewFactory } from '@/modules/previews/services/createObjectPreview'
import { createAppTokenFactory } from '@/modules/core/services/tokens'
import {
  storeApiTokenFactory,
  storeTokenResourceAccessDefinitionsFactory,
  storeTokenScopesFactory,
  storeUserServerAppTokenFactory
} from '@/modules/core/repositories/tokens'
import {
  getPrivateObjectsServerOrigin,
  getServerOrigin,
  previewServiceShouldUsePrivateObjectsServerUrl
} from '@/modules/shared/helpers/envHelper'
import { requestObjectPreviewFactory } from '@/modules/previews/queues/previews'
import type { Queue } from 'bull'
import type { Knex } from 'knex'
import type { Optional } from '@speckle/shared'
import { fileURLToPath } from 'url'
import { allowCrossOriginResourceAccessMiddelware } from '@/modules/shared/middleware/security'

const httpErrorImage = (httpErrorCode: number) =>
  fileURLToPath(
    import.meta.resolve(`#/assets/previews/images/preview_${httpErrorCode}.png`)
  )

const noPreviewImage = () =>
  fileURLToPath(import.meta.resolve('#/assets/previews/images/no_preview.png'))

const buildCreateObjectPreviewFunction = ({
  projectDb,
  previewRequestQueue,
  responseQueueName
}: {
  projectDb: Knex
  previewRequestQueue: Queue
  responseQueueName: string
}) => {
  return createObjectPreviewFactory({
    requestObjectPreview: requestObjectPreviewFactory({
      queue: previewRequestQueue,
      responseQueue: responseQueueName
    }),
    // use the private server origin if defined, otherwise use the public server origin
    serverOrigin: previewServiceShouldUsePrivateObjectsServerUrl()
      ? getPrivateObjectsServerOrigin()
      : getServerOrigin(),
    storeObjectPreview: storeObjectPreviewFactory({ db: projectDb }),
    getStreamCollaborators: getStreamCollaboratorsFactory({ db }),
    createAppToken: createAppTokenFactory({
      storeApiToken: storeApiTokenFactory({ db }),
      storeTokenScopes: storeTokenScopesFactory({ db }),
      storeTokenResourceAccessDefinitions: storeTokenResourceAccessDefinitionsFactory({
        db
      }),
      storeUserServerAppToken: storeUserServerAppTokenFactory({ db })
    })
  })
}

const checkStreamPermissions = checkStreamPermissionsFactory({
  validateScopes,
  authorizeResolver,
  // getting the stream from the main DB, cause it needs to join on roles
  getStream: getStreamFactory({ db })
})

export const previewRouterFactory = ({
  previewRequestQueue,
  responseQueueName
}: {
  previewRequestQueue: Queue
  responseQueueName: string
}): Router => {
  const app = Router()

  const addRoute = (
    path: string,
    findObjectId: (
      params: Record<string, string>,
      projectDb: Knex
    ) => Promise<Optional<string>>,
    refuse = (res: Response, httpErrorCode: number) =>
      res.sendFile(httpErrorImage(httpErrorCode))
  ) => {
    const middlewares = [cors(), allowCrossOriginResourceAccessMiddelware()]
    app.options(path, ...middlewares)
    app.get(path, ...middlewares, async (req, res) => {
      const { hasPermissions, httpErrorCode } = await checkStreamPermissions(req)
      if (!hasPermissions) return refuse(res, httpErrorCode)

      const { streamId, angle } = req.params
      const projectDb = await getProjectDbClient({ projectId: streamId })
      const objectId = await findObjectId(req.params, projectDb)
      if (!objectId) return res.sendFile(noPreviewImage())

      const sendObjectPreview = sendObjectPreviewFactory({
        // getting the stream from the projectDb here, to handle preview data properly
        getStream: getStreamFactory({ db: projectDb }),
        getObjectPreviewBufferOrFilepath: getObjectPreviewBufferOrFilepathFactory({
          logger: req.log,
          getObject: getFormattedObjectFactory({ db: projectDb }),
          getObjectPreviewInfo: getObjectPreviewInfoFactory({ db: projectDb }),
          createObjectPreview: buildCreateObjectPreviewFunction({
            projectDb,
            previewRequestQueue,
            responseQueueName
          }),
          getPreviewImage: getPreviewImageFactory({ db: projectDb })
        }),
        makeOgImage
      })
      return await sendObjectPreview(req, res, streamId, objectId, angle)
    })
  }

  addRoute('/preview/:streamId/:angle?', async ({ streamId }, projectDb) => {
    const { commits } = await legacyGetPaginatedStreamCommitsPageFactory({
      db: projectDb
    })({ streamId, limit: 1, ignoreGlobalsBranch: true, cursor: undefined })
    return commits[0]?.referencedObject
  })

  addRoute(
    '/preview/:streamId/branches/:branchName/:angle?',
    async ({ streamId, branchName }, projectDb) => {
      const branch = await getStreamBranchByNameFactory({ db: projectDb })(
        streamId,
        branchName
      )
      if (!branch) return undefined
      const { commits } = await getPaginatedBranchCommitsItemsFactory({
        db: projectDb
      })({ branchId: branch.id, limit: 1, cursor: undefined })
      return commits[0]?.referencedObject
    }
  )

  addRoute(
    '/preview/:streamId/commits/:commitId/:angle?',
    async ({ streamId, commitId }, projectDb) => {
      const commit = await getCommitFactory({ db: projectDb })(commitId, { streamId })
      return commit?.referencedObject
    }
  )

  addRoute(
    '/preview/:streamId/objects/:objectId/:angle?',
    async ({ objectId }) => objectId,
    (res) => res.status(403).end()
  )

  return app
}
