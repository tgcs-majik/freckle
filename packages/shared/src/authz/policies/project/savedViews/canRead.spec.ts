import { describe, expect, it } from 'vitest'
import { Roles } from '../../../../core/constants.js'
import {
  getEnvFake,
  getProjectFake,
  getSavedViewFake,
  getWorkspaceFake,
  getWorkspacePlanFake
} from '../../../../tests/fakes.js'
import { OverridesOf } from '../../../../tests/helpers/types.js'
import {
  SavedViewNoAccessError,
  SavedViewNotFoundError
} from '../../../domain/authErrors.js'
import { SavedViewVisibility } from '../../../domain/savedViews/types.js'
import { canReadSavedViewPolicy } from './canRead.js'

describe('canReadSavedViewPolicy', () => {
  const args = {
    userId: 'user-id',
    projectId: 'project-id',
    savedViewId: 'saved-view-id'
  }
  const buildSUT = (overrides?: OverridesOf<typeof canReadSavedViewPolicy>) =>
    canReadSavedViewPolicy({
      getSavedView: getSavedViewFake({
        authorId: 'another-user-id',
        visibility: SavedViewVisibility.authorOnly
      }),
      getProject: getProjectFake({ workspaceId: 'workspace-id' }),
      getProjectRole: async () => Roles.Stream.Owner,
      getEnv: getEnvFake({
        FF_WORKSPACES_MODULE_ENABLED: true,
        FF_SAVED_VIEWS_ENABLED: true
      }),
      getServerRole: async () => Roles.Server.User,
      getWorkspace: getWorkspaceFake(),
      getWorkspacePlan: getWorkspacePlanFake(),
      getWorkspaceRole: async () => Roles.Workspace.Admin,
      getWorkspaceSsoProvider: async () => null,
      getWorkspaceSsoSession: async () => null,
      getAdminOverrideEnabled: async () => false,
      ...overrides
    })

  it('succeeds for the author of a view that is not shared', async () => {
    const result = await buildSUT()({ ...args, userId: 'another-user-id' })
    expect(result).toBeAuthOKResult()
  })

  it('fails for everybody else, even the owner of the project', async () => {
    const result = await buildSUT()(args)
    expect(result).toBeAuthErrorResult({ code: SavedViewNoAccessError.code })
  })

  it('fails for a view that does not exist, unless that is allowed', async () => {
    const sut = buildSUT({ getSavedView: async () => null })
    expect(await sut(args)).toBeAuthErrorResult({ code: SavedViewNotFoundError.code })
    expect(await sut({ ...args, allowNonExistent: true })).toBeAuthOKResult()
  })
})
