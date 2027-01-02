import { describe, expect, it } from 'vitest'
import { Roles, SeatTypes } from '../../../core/constants.js'
import {
  getEnvFake,
  getProjectFake,
  getWorkspaceFake,
  getWorkspacePlanFake
} from '../../../tests/fakes.js'
import { WorkspaceFeatureFlags } from '../../../workspaces/index.js'
import {
  DashboardNoProjectsError,
  DashboardNotFoundError,
  DashboardNotOwnerError,
  DashboardProjectsNotEnoughPermissionsError,
  DashboardsNotEnabledError,
  ServerNoSessionError,
  ServerNotEnoughPermissionsError,
  WorkspaceNoEditorSeatError,
  WorkspaceNotEnoughPermissionsError,
  WorkspacePlanNoFeatureAccessError
} from '../../domain/authErrors.js'
import { ensureDashboardProjectsReadAccess } from '../../fragments/dashboards.js'
import { canCreateDashboardsPolicy } from '../workspace/canCreateDashboards.js'
import { canListDashboardsPolicy } from '../workspace/canListDashboards.js'
import { canCreateDashboardTokenPolicy } from './canCreateToken.js'
import { canDeleteDashboardPolicy } from './canDelete.js'
import { canEditDashboardPolicy } from './canEdit.js'
import { canReadDashboardPolicy } from './canRead.js'

const userId = 'user-id'
const workspaceId = 'workspace-id'
const dashboardId = 'dashboard-id'

type Loaders = Parameters<typeof canCreateDashboardTokenPolicy>[0] &
  Parameters<typeof canDeleteDashboardPolicy>[0]

// Each loader answers only for the user, workspace and dashboard it is about
const ofUser =
  <T>(value: T) =>
  async (asked: { userId: string; workspaceId?: string }) =>
    asked.userId === userId && (asked.workspaceId ?? workspaceId) === workspaceId
      ? value
      : null

const aDashboard =
  (overrides?: { ownerId?: string; projectIds?: string[] }) =>
  async (asked: { dashboardId: string }) =>
    asked.dashboardId === dashboardId
      ? {
          id: dashboardId,
          ownerId: 'another-user-id',
          workspaceId,
          projectIds: ['project-id'],
          ...overrides
        }
      : null

// A workspace member with an editor seat, who did not make the dashboard
const buildLoaders = (overrides?: Partial<Loaders>): Loaders => ({
  getEnv: getEnvFake({
    FF_DASHBOARDS_MODULE_ENABLED: true,
    FF_WORKSPACES_MODULE_ENABLED: true
  }),
  getAdminOverrideEnabled: async () => false,
  getServerRole: ofUser(Roles.Server.User),
  getDashboard: aDashboard(),
  getWorkspace: getWorkspaceFake({ id: workspaceId }),
  getWorkspacePlan: async (asked) =>
    asked.workspaceId === workspaceId
      ? await getWorkspacePlanFake({
          workspaceId,
          featureFlags: WorkspaceFeatureFlags.dashboards
        })()
      : null,
  getWorkspaceRole: ofUser(Roles.Workspace.Member),
  getWorkspaceSeat: ofUser(SeatTypes.Editor),
  getWorkspaceSsoProvider: async () => null,
  getWorkspaceSsoSession: async () => null,
  getProject: getProjectFake({ workspaceId }),
  getProjectRole: ofUser(Roles.Stream.Reviewer),
  ...overrides
})

const args = { userId, workspaceId, dashboardId }

const ofOneDashboard = [
  { name: 'canCreateToken', policy: canCreateDashboardTokenPolicy },
  { name: 'canDelete', policy: canDeleteDashboardPolicy },
  { name: 'canEdit', policy: canEditDashboardPolicy },
  { name: 'canRead', policy: canReadDashboardPolicy }
]
const ofTheWorkspace = [
  { name: 'canCreateDashboards', policy: canCreateDashboardsPolicy },
  { name: 'canListDashboards', policy: canListDashboardsPolicy }
]
const all = [...ofOneDashboard, ...ofTheWorkspace]
const pick = (...names: string[]) => all.filter(({ name }) => names.includes(name))

describe('the dashboard policies', () => {
  it.each(all)('$name fails if the server has no dashboards', async ({ policy }) => {
    const result = await policy(
      buildLoaders({ getEnv: getEnvFake({ FF_DASHBOARDS_MODULE_ENABLED: false }) })
    )(args)
    expect(result).toBeAuthErrorResult({ code: DashboardsNotEnabledError.code })
  })

  it.each(ofOneDashboard)(
    '$name fails if there is no such dashboard',
    async ({ policy }) => {
      const result = await policy(buildLoaders())({ ...args, dashboardId: 'other' })
      expect(result).toBeAuthErrorResult({ code: DashboardNotFoundError.code })
    }
  )

  it.each(all)('$name fails if the workspace has no plan', async ({ policy }) => {
    const result = await policy(buildLoaders({ getWorkspacePlan: async () => null }))(
      args
    )
    expect(result).toBeAuthErrorResult({ code: WorkspacePlanNoFeatureAccessError.code })
  })

  it.each(all)(
    '$name fails if the workspace has other features, but no dashboards',
    async ({ policy }) => {
      const result = await policy(
        buildLoaders({
          getWorkspacePlan: getWorkspacePlanFake({
            workspaceId,
            featureFlags: WorkspaceFeatureFlags.accIntegration
          })
        })
      )(args)
      expect(result).toBeAuthErrorResult({
        code: WorkspacePlanNoFeatureAccessError.code
      })
    }
  )

  it.each(
    pick(
      'canCreateToken',
      'canEdit',
      'canRead',
      'canCreateDashboards',
      'canListDashboards'
    )
  )('$name succeeds for a workspace member with a seat', async ({ policy }) => {
    expect(await policy(buildLoaders())(args)).toBeAuthOKResult()
  })

  it.each(
    pick(
      'canCreateToken',
      'canEdit',
      'canRead',
      'canCreateDashboards',
      'canListDashboards'
    )
  )('$name fails for a guest of the workspace', async ({ policy }) => {
    const result = await policy(
      buildLoaders({ getWorkspaceRole: ofUser(Roles.Workspace.Guest) })
    )(args)
    expect(result).toBeAuthErrorResult({
      code: WorkspaceNotEnoughPermissionsError.code
    })
  })

  it.each(pick('canCreateToken', 'canDelete', 'canEdit', 'canCreateDashboards'))(
    '$name fails without an editor seat',
    async ({ policy }) => {
      const result = await policy(
        buildLoaders({
          // Not even the admin who made the dashboard
          getWorkspaceRole: ofUser(Roles.Workspace.Admin),
          getDashboard: aDashboard({ ownerId: userId }),
          getWorkspaceSeat: ofUser(SeatTypes.Viewer)
        })
      )(args)
      expect(result).toBeAuthErrorResult({ code: WorkspaceNoEditorSeatError.code })
    }
  )

  it.each(pick('canRead', 'canListDashboards'))(
    '$name succeeds without an editor seat',
    async ({ policy }) => {
      const result = await policy(
        buildLoaders({ getWorkspaceSeat: ofUser(SeatTypes.Viewer) })
      )(args)
      expect(result).toBeAuthOKResult()
    }
  )

  const serverAdmin = {
    getServerRole: ofUser(Roles.Server.Admin),
    getWorkspaceRole: async () => null,
    getWorkspaceSeat: async () => null
  }

  it.each(pick('canDelete', 'canEdit', 'canRead', 'canCreateDashboards'))(
    '$name succeeds for a server admin only if admins may do everything',
    async ({ policy }) => {
      const withOverride = buildLoaders({
        ...serverAdmin,
        getAdminOverrideEnabled: async () => true
      })
      expect(await policy(withOverride)(args)).toBeAuthOKResult()
      expect((await policy(buildLoaders(serverAdmin))(args)).isErr).toBe(true)
      // The setting is for admins, not for everybody
      const another = { ...args, userId: 'another-user-id' }
      expect((await policy(withOverride)(another)).isErr).toBe(true)
    }
  )

  it.each(pick('canCreateToken', 'canListDashboards'))(
    '$name fails for a server admin from outside the workspace',
    async ({ policy }) => {
      const result = await policy(
        buildLoaders({ ...serverAdmin, getAdminOverrideEnabled: async () => true })
      )(args)
      expect(result).toBeAuthErrorResult({
        code: WorkspaceNotEnoughPermissionsError.code
      })
    }
  )

  it.each([
    { name: 'canCreateToken', code: WorkspaceNotEnoughPermissionsError.code },
    { name: 'canDelete', code: WorkspaceNoEditorSeatError.code },
    { name: 'canEdit', code: WorkspaceNotEnoughPermissionsError.code },
    { name: 'canRead', code: ServerNoSessionError.code },
    { name: 'canCreateDashboards', code: WorkspaceNotEnoughPermissionsError.code },
    { name: 'canListDashboards', code: WorkspaceNotEnoughPermissionsError.code }
  ])('$name fails if the user is not logged in', async ({ name, code }) => {
    const [{ policy }] = pick(name)
    const result = await policy(buildLoaders())({ ...args, userId: undefined })
    expect(result).toBeAuthErrorResult({ code })
  })
})

describe('canReadDashboardPolicy', () => {
  it('fails for a guest of the server', async () => {
    const result = await canReadDashboardPolicy(
      buildLoaders({ getServerRole: ofUser(Roles.Server.Guest) })
    )(args)
    expect(result).toBeAuthErrorResult({ code: ServerNotEnoughPermissionsError.code })
  })
})

describe('canDeleteDashboardPolicy', () => {
  it('fails for a member who did not make the dashboard', async () => {
    const result = await canDeleteDashboardPolicy(buildLoaders())(args)
    expect(result).toBeAuthErrorResult({ code: DashboardNotOwnerError.code })
  })

  it('succeeds for the member who made the dashboard', async () => {
    const result = await canDeleteDashboardPolicy(
      buildLoaders({ getDashboard: aDashboard({ ownerId: userId }) })
    )(args)
    expect(result).toBeAuthOKResult()
  })

  it('succeeds for an admin of the workspace', async () => {
    const result = await canDeleteDashboardPolicy(
      buildLoaders({ getWorkspaceRole: ofUser(Roles.Workspace.Admin) })
    )(args)
    expect(result).toBeAuthOKResult()
  })
})

describe('canCreateDashboardTokenPolicy', () => {
  it('fails if the dashboard has no projects', async () => {
    const result = await canCreateDashboardTokenPolicy(
      buildLoaders({ getDashboard: aDashboard({ projectIds: [] }) })
    )(args)
    expect(result).toBeAuthErrorResult({ code: DashboardNoProjectsError.code })
  })

  it('names the projects that the user cannot read', async () => {
    const result = await canCreateDashboardTokenPolicy(
      buildLoaders({
        getDashboard: aDashboard({ projectIds: ['mine', 'secret', 'gone'] }),
        getProject: async ({ projectId }) =>
          projectId === 'gone' ? null : await getProjectFake({ id: projectId })(),
        getProjectRole: async ({ projectId }) =>
          projectId === 'mine' ? Roles.Stream.Reviewer : null
      })
    )(args)
    expect(result).toBeAuthErrorResult({
      code: DashboardProjectsNotEnoughPermissionsError.code,
      payload: { projectIds: ['secret', 'gone'] }
    })
  })
})

describe('ensureDashboardProjectsReadAccess', () => {
  it('fails if there is no such dashboard', async () => {
    const result = await ensureDashboardProjectsReadAccess(buildLoaders())({
      userId,
      dashboardId: 'other'
    })
    expect(result).toBeAuthErrorResult({ code: DashboardNotFoundError.code })
  })
})
