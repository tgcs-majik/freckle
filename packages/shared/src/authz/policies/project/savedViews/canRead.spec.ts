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
  ProjectNoAccessError,
  SavedViewNoAccessError,
  SavedViewNotFoundError
} from '../../../domain/authErrors.js'
import { ProjectVisibility } from '../../../domain/projects/types.js'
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

  describe('of a view that is shared', () => {
    const shared = {
      getSavedView: getSavedViewFake({
        authorId: 'another-user-id',
        visibility: SavedViewVisibility.public
      })
    }
    const stranger = {
      getProjectRole: async () => null,
      getWorkspaceRole: async () => null
    }

    it('succeeds for everybody who can read the project', async () => {
      const result = await buildSUT({
        ...shared,
        getProjectRole: async () => Roles.Stream.Reviewer,
        getWorkspaceRole: async () => Roles.Workspace.Guest
      })(args)
      expect(result).toBeAuthOKResult()
    })

    it('succeeds for a stranger if the project is public', async () => {
      const result = await buildSUT({
        ...shared,
        ...stranger,
        getProject: getProjectFake({
          workspaceId: 'workspace-id',
          visibility: ProjectVisibility.Public
        })
      })({ ...args, userId: undefined })
      expect(result).toBeAuthOKResult()
    })

    it.each([true, false])(
      'fails for a stranger otherwise (may be missing: %s)',
      async (allowNonExistent) => {
        const result = await buildSUT({ ...shared, ...stranger })({
          ...args,
          allowNonExistent
        })
        expect(result).toBeAuthErrorResult({ code: ProjectNoAccessError.code })
      }
    )
  })

  it('fails for the author without access to the project', async () => {
    const result = await buildSUT({
      getProjectRole: async () => null,
      getWorkspaceRole: async () => null
    })({ ...args, userId: 'another-user-id' })
    expect(result).toBeAuthErrorResult({ code: ProjectNoAccessError.code })
  })

  it('fails for a view that does not exist, unless that is allowed', async () => {
    const sut = buildSUT({ getSavedView: async () => null })
    expect(await sut(args)).toBeAuthErrorResult({ code: SavedViewNotFoundError.code })
    expect(await sut({ ...args, allowNonExistent: true })).toBeAuthOKResult()
  })
})
