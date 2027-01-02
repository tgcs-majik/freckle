import { describe, expect, it } from 'vitest'
import { Roles } from '../../../core/constants.js'
import { getEnvFake, getWorkspaceFake } from '../../../tests/fakes.js'
import { OverridesOf } from '../../../tests/helpers/types.js'
import {
  ServerNotEnoughPermissionsError,
  WorkspaceNotEnoughPermissionsError,
  WorkspacesNotEnabledError
} from '../../domain/authErrors.js'
import { canInviteToWorkspacePolicy } from './canInvite.js'

describe('canInviteToWorkspacePolicy', () => {
  const canInvite = (overrides?: OverridesOf<typeof canInviteToWorkspacePolicy>) =>
    canInviteToWorkspacePolicy({
      getEnv: getEnvFake({ FF_WORKSPACES_MODULE_ENABLED: true }),
      getServerRole: async () => Roles.Server.User,
      getWorkspace: getWorkspaceFake(),
      getWorkspaceRole: async () => Roles.Workspace.Admin,
      getWorkspaceSsoProvider: async () => null,
      getWorkspaceSsoSession: async () => null,
      ...overrides
    })({ userId: 'user-id', workspaceId: 'workspace-id' })

  it('succeeds for an admin of the workspace', async () => {
    expect(await canInvite()).toBeAuthOKResult()
  })

  it('fails for a member of the workspace', async () => {
    const result = await canInvite({
      getWorkspaceRole: async () => Roles.Workspace.Member
    })
    expect(result).toBeAuthErrorResult({
      code: WorkspaceNotEnoughPermissionsError.code
    })
  })

  it('fails for a guest of the server', async () => {
    const result = await canInvite({ getServerRole: async () => Roles.Server.Guest })
    expect(result).toBeAuthErrorResult({ code: ServerNotEnoughPermissionsError.code })
  })

  it('fails if the server has no workspaces', async () => {
    const result = await canInvite({
      getEnv: getEnvFake({ FF_WORKSPACES_MODULE_ENABLED: false })
    })
    expect(result).toBeAuthErrorResult({ code: WorkspacesNotEnabledError.code })
  })
})
