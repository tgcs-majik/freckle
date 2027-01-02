import { db } from '@/db/knex'
import { getBlobsFactory } from '@/modules/blobstorage/repositories'
import {
  getCommentFactory,
  getCommentsResourcesFactory,
  insertCommentLinksFactory,
  insertCommentsFactory,
  markCommentUpdatedFactory,
  markCommentViewedFactory
} from '@/modules/comments/repositories/comments'
import { validateInputAttachmentsFactory } from '@/modules/comments/services/commentTextService'
import {
  createCommentReplyAndNotifyFactory,
  createCommentThreadAndNotifyFactory
} from '@/modules/comments/services/management'
import {
  createBranchFactory,
  getBranchByIdFactory,
  getBranchesByIdsFactory,
  getBranchLatestCommitsFactory,
  getStreamBranchByNameFactory,
  getStreamBranchesByNameFactory,
  markCommitBranchUpdatedFactory
} from '@/modules/core/repositories/branches'
import {
  createCommitFactory,
  getAllBranchCommitsFactory,
  getCommitsAndTheirBranchIdsFactory,
  getSpecificBranchCommitsFactory,
  insertBranchCommitsFactory,
  insertStreamCommitsFactory
} from '@/modules/core/repositories/commits'
import {
  getObjectFactory,
  getStreamObjectsFactory,
  storeSingleObjectIfNotFoundFactory
} from '@/modules/core/repositories/objects'
import {
  storeProjectFactory,
  storeProjectRoleFactory
} from '@/modules/core/repositories/projects'
import {
  getOnboardingBaseStreamFactory,
  getStreamCollaboratorsFactory,
  getStreamFactory,
  markOnboardingBaseStreamFactory
} from '@/modules/core/repositories/streams'
import { getFirstAdminFactory, getUserFactory } from '@/modules/core/repositories/users'
import { createBranchAndNotifyFactory } from '@/modules/core/services/branch/management'
import { createCommitByBranchIdFactory } from '@/modules/core/services/commit/management'
import {
  getViewerResourcesForCommentFactory,
  getViewerResourcesForCommentsFactory,
  getViewerResourcesFromLegacyIdentifiersFactory
} from '@/modules/core/services/commit/viewerResources'
import { createObjectFactory } from '@/modules/core/services/objects/management'
import { createNewProjectFactory } from '@/modules/core/services/projects'
import { downloadCommitFactory } from '@/modules/cross-server-sync/services/commit'
import { ensureOnboardingProjectFactory } from '@/modules/cross-server-sync/services/onboardingProject'
import { downloadProjectFactory } from '@/modules/cross-server-sync/services/project'
import { getEventBus } from '@/modules/shared/services/eventBus'
import {
  getViewerResourceGroupsFactory,
  getViewerResourceItemsUngroupedFactory
} from '@/modules/viewer/services/viewerResources'
import {
  getModelHomeSavedViewFactory,
  getSavedViewFactory
} from '@/modules/viewer/repositories/savedViews'
import type { Knex } from 'knex'

/**
 * The project can be in the database of a region. Its members and the users never are
 */
export const buildDownloadCommit = (projectDb: Knex) => {
  const getObject = getObjectFactory({ db: projectDb })
  const getStreamObjects = getStreamObjectsFactory({ db: projectDb })
  const validateInputAttachments = validateInputAttachmentsFactory({
    getBlobs: getBlobsFactory({ db: projectDb })
  })
  const insertComments = insertCommentsFactory({ db: projectDb })
  const insertCommentLinks = insertCommentLinksFactory({ db: projectDb })
  const getCommentsResources = getCommentsResourcesFactory({ db: projectDb })
  const emitEvent = getEventBus().emit

  const getViewerResourcesFromLegacyIdentifiers =
    getViewerResourcesFromLegacyIdentifiersFactory({
      getViewerResourcesForComments: getViewerResourcesForCommentsFactory({
        getCommentsResources,
        getViewerResourcesFromLegacyIdentifiers: (...args) =>
          getViewerResourcesFromLegacyIdentifiers(...args) // recursive dep
      }),
      getCommitsAndTheirBranchIds: getCommitsAndTheirBranchIdsFactory({
        db: projectDb
      }),
      getStreamObjects
    })

  return downloadCommitFactory({
    getStream: getStreamFactory({ db: projectDb }),
    getStreamBranchByName: getStreamBranchByNameFactory({ db: projectDb }),
    getStreamCollaborators: getStreamCollaboratorsFactory({ db }),
    getUser: getUserFactory({ db }),
    createCommitByBranchId: createCommitByBranchIdFactory({
      createCommit: createCommitFactory({ db: projectDb }),
      getObject,
      getBranchById: getBranchByIdFactory({ db: projectDb }),
      insertStreamCommits: insertStreamCommitsFactory({ db: projectDb }),
      insertBranchCommits: insertBranchCommitsFactory({ db: projectDb }),
      markCommitBranchUpdated: markCommitBranchUpdatedFactory({ db: projectDb }),
      emitEvent
    }),
    createObject: createObjectFactory({
      storeSingleObjectIfNotFoundFactory: storeSingleObjectIfNotFoundFactory({
        db: projectDb
      })
    }),
    getObject,
    createCommentThreadAndNotify: createCommentThreadAndNotifyFactory({
      getViewerResourceItemsUngrouped: getViewerResourceItemsUngroupedFactory({
        getViewerResourceGroups: getViewerResourceGroupsFactory({
          getStreamObjects,
          getBranchLatestCommits: getBranchLatestCommitsFactory({ db: projectDb }),
          getStreamBranchesByName: getStreamBranchesByNameFactory({ db: projectDb }),
          getSpecificBranchCommits: getSpecificBranchCommitsFactory({ db: projectDb }),
          getAllBranchCommits: getAllBranchCommitsFactory({ db: projectDb }),
          getBranchesByIds: getBranchesByIdsFactory({ db: projectDb }),
          getSavedView: getSavedViewFactory({ db: projectDb }),
          getModelHomeSavedView: getModelHomeSavedViewFactory({ db: projectDb })
        })
      }),
      validateInputAttachments,
      insertComments,
      insertCommentLinks,
      markCommentViewed: markCommentViewedFactory({ db: projectDb }),
      emitEvent
    }),
    createCommentReplyAndNotify: createCommentReplyAndNotifyFactory({
      getComment: getCommentFactory({ db: projectDb }),
      validateInputAttachments,
      insertComments,
      insertCommentLinks,
      markCommentUpdated: markCommentUpdatedFactory({ db: projectDb }),
      emitEvent,
      getViewerResourcesForComment: getViewerResourcesForCommentFactory({
        getCommentsResources,
        getViewerResourcesFromLegacyIdentifiers
      })
    })
  })
}

/**
 * New projects go to the main database, this does not support regions
 */
export const buildDownloadProject = () => {
  const getStreamBranchByName = getStreamBranchByNameFactory({ db })
  const emitEvent = getEventBus().emit

  return downloadProjectFactory({
    downloadCommit: buildDownloadCommit(db),
    createNewProject: createNewProjectFactory({
      storeProject: storeProjectFactory({ db }),
      storeProjectRole: storeProjectRoleFactory({ db }),
      emitEvent
    }),
    getUser: getUserFactory({ db }),
    getStreamBranchByName,
    createBranchAndNotify: createBranchAndNotifyFactory({
      getStreamBranchByName,
      createBranch: createBranchFactory({ db }),
      eventEmit: emitEvent
    })
  })
}

export const buildEnsureOnboardingProject = () =>
  ensureOnboardingProjectFactory({
    getOnboardingBaseStream: getOnboardingBaseStreamFactory({ db }),
    getFirstAdmin: getFirstAdminFactory({ db }),
    downloadProject: buildDownloadProject(),
    markOnboardingBaseStream: markOnboardingBaseStreamFactory({ db })
  })
