import type { Logger } from '@/observability/logging'
import { crossServerSyncLogger } from '@/observability/logging'
import { CrossServerProjectSyncError } from '@/modules/cross-server-sync/errors'
import type { GraphQLClient } from '@/modules/cross-server-sync/utils/graphqlClient'
import {
  createApolloClient,
  gql,
  assertValidGraphQLResult
} from '@/modules/cross-server-sync/utils/graphqlClient'
import { parseServerUrl } from '@/modules/cross-server-sync/utils/url'
import type { CrossSyncProjectMetadataQuery } from '@/modules/core/graph/generated/graphql'
import { omit } from 'lodash-es'
import { getFrontendOrigin } from '@/modules/shared/helpers/envHelper'
import type {
  DownloadCommit,
  DownloadProject
} from '@/modules/cross-server-sync/domain/operations'
import type {
  CreateBranchAndNotify,
  GetStreamBranchByName
} from '@/modules/core/domain/branches/operations'
import type { CreateProject } from '@/modules/core/domain/projects/operations'
import type { GetUser } from '@/modules/core/domain/users/operations'

type ProjectMetadata = Awaited<ReturnType<typeof getProjectMetadata>>

/** More than any real project has, so that no server can fill the memory of this one */
const MAX_VERSION_COUNT = 100_000

const PROJECT_PATH_RGX = /^\/projects\/(\w+)/i

const projectMetadataQuery = gql`
  query CrossSyncProjectMetadata($id: String!, $versionsCursor: String) {
    project(id: $id) {
      id
      name
      description
      visibility
      versions(limit: 100, cursor: $versionsCursor) {
        totalCount
        cursor
        items {
          id
          createdAt
          model {
            id
            name
          }
        }
      }
    }
  }
`

type GetLocalResourcesDeps = {
  getUser: GetUser
}

const getLocalResourcesFactory =
  (deps: GetLocalResourcesDeps) => async (params: { authorId: string }) => {
    const { authorId } = params
    const user = await deps.getUser(authorId)
    if (!user) {
      throw new CrossServerProjectSyncError('Target author not found')
    }

    return { user }
  }

const parseIncomingUrl = (projectUrl: string) => {
  const url = parseServerUrl(projectUrl, PROJECT_PATH_RGX)
  if (!url) {
    throw new CrossServerProjectSyncError('Invalid project URL')
  }

  return { origin: url.origin, projectId: url.ids[0] }
}

const getProjectMetadata = async (params: {
  client: GraphQLClient
  projectId: string
}) => {
  const { client, projectId } = params

  // Load all pages of versions
  const loadPage = async (versionsCursor?: string | null) => {
    const res = await client.query<CrossSyncProjectMetadataQuery>({
      query: projectMetadataQuery,
      variables: { id: projectId, versionsCursor }
    })
    assertValidGraphQLResult(res, 'Project metadata query')
    return res.data.project
  }

  let page = await loadPage()
  const projectInfo = omit(page, ['versions'])
  const versionsById = new Map<string, (typeof page)['versions']['items'][number]>()
  while (true) {
    const { items, cursor } = page.versions
    const knownVersions = versionsById.size
    items.forEach((version) => versionsById.set(version.id, version))
    if (versionsById.size > MAX_VERSION_COUNT) {
      throw new CrossServerProjectSyncError('The project has too many versions')
    }
    if (!cursor) break
    if (versionsById.size === knownVersions) {
      throw new CrossServerProjectSyncError(
        'The other server gives more and more pages without new versions'
      )
    }
    page = await loadPage(cursor)
  }

  // Sort versions from old to new
  const versions = [...versionsById.values()].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  )

  return { projectInfo, versions }
}

type EnsureBranchDeps = {
  getStreamBranchByName: GetStreamBranchByName
  createBranchAndNotify: CreateBranchAndNotify
}

const ensureBranchFactory =
  (deps: EnsureBranchDeps) =>
  async (params: { streamId: string; branchName: string; authorId: string }) => {
    const { streamId, branchName, authorId } = params
    const existingBranch = await deps.getStreamBranchByName(streamId, branchName)
    if (!existingBranch) {
      const newBranch = await deps.createBranchAndNotify(
        {
          streamId,
          name: branchName
        },
        authorId
      )
      return newBranch
    }

    return existingBranch
  }

type ImportVersionsDeps = {
  downloadCommit: DownloadCommit
} & EnsureBranchDeps

const importVersionsFactory =
  (deps: ImportVersionsDeps) =>
  async (params: {
    logger: Logger
    projectInfo: ProjectMetadata
    localProjectId: string
    localAuthorId: string
    origin: string
    syncComments?: boolean
    token?: string
  }) => {
    const {
      logger,
      projectInfo,
      origin,
      localProjectId,
      syncComments,
      localAuthorId,
      token
    } = params
    const projectId = projectInfo.projectInfo.id

    logger.debug(`Serially downloading ${projectInfo.versions.length} versions...`)
    for (const version of projectInfo.versions) {
      // Ensure branch exists
      const branchName = version.model.name
      await ensureBranchFactory(deps)({
        streamId: localProjectId,
        branchName,
        authorId: localAuthorId
      })

      // Actually download
      const url = new URL(
        `/projects/${projectId}/models/${version.model.id}@${version.id}`,
        origin
      )

      await deps.downloadCommit(
        {
          commitUrl: url.toString(),
          targetStreamId: localProjectId,
          commentAuthorId: syncComments ? localAuthorId : undefined,
          branchName,
          token
        },
        { logger }
      )
    }
  }

type DownloadProjectDeps = {
  createNewProject: CreateProject
} & GetLocalResourcesDeps &
  ImportVersionsDeps

/**
 * Downloads a project from an external FE2 Speckle server instance
 */
export const downloadProjectFactory =
  (deps: DownloadProjectDeps): DownloadProject =>
  async (params, options) => {
    const { projectUrl, authorId, syncComments, token, workspaceId, regionKey } = params
    const { logger = crossServerSyncLogger } = options || {}

    logger.info(`Project download started at: ${new Date().toISOString()}`)

    const localResources = await getLocalResourcesFactory(deps)({ authorId })
    const parsedUrl = parseIncomingUrl(projectUrl)
    const client = await createApolloClient(parsedUrl.origin, { token })

    logger.debug(`Resolving project metadata and associated versions...`)
    const projectInfo = await getProjectMetadata({
      client,
      projectId: parsedUrl.projectId
    })

    logger.debug(`Creating project locally...`)
    const project = await deps.createNewProject({
      ...projectInfo.projectInfo,
      workspaceId,
      ownerId: localResources.user.id,
      regionKey
    })

    await importVersionsFactory(deps)({
      logger,
      projectInfo,
      localProjectId: project.id,
      localAuthorId: localResources.user.id,
      origin: parsedUrl.origin,
      syncComments,
      token
    })
    logger.info(`Project download completed at: ${new Date().toISOString()}`)

    const newProjectUrl = new URL(
      `/projects/${project.id}`,
      getFrontendOrigin()
    ).toString()
    logger.info(`New Project URL: ${newProjectUrl}`)

    return {
      newProjectUrl,
      projectId: project.id,
      project
    }
  }
