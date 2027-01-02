import { describe, expect, it } from 'vitest'
import {
  ensureModelCanBeCreatedFragment,
  ensureWorkspaceProjectCanBeCreatedFragment,
  ensureWorkspaceRoleAndSessionFragment,
  ensureWorkspacesEnabledFragment,
  ensureUserIsWorkspaceAdminFragment,
  ensureCanUseWorkspacePlanFeatureFragment
} from './workspaces.js'
import cryptoRandomString from 'crypto-random-string'
import {
  AllAuthErrors,
  PersonalProjectsLimitedError,
  ProjectNotFoundError,
  ServerNoAccessError,
  ServerNoSessionError,
  ServerNotEnoughPermissionsError,
  WorkspaceLimitsReachedError,
  WorkspaceNoAccessError,
  WorkspaceNoEditorSeatError,
  WorkspaceNotEnoughPermissionsError,
  WorkspacePlanNoFeatureAccessError,
  WorkspaceReadOnlyError,
  WorkspacesNotEnabledError,
  WorkspaceSsoSessionNoAccessError
} from '../domain/authErrors.js'
import { OverridesOf } from '../../tests/helpers/types.js'
import { goneAfter } from '../../tests/helpers/utils.js'
import { parseFeatureFlags } from '../../environment/index.js'
import { Roles, SeatTypes } from '../../core/constants.js'
import {
  getEnvFake,
  getProjectFake,
  getWorkspaceFake,
  getWorkspacePlanFake
} from '../../tests/fakes.js'
import {
  PaidWorkspacePlans,
  PaidWorkspacePlanStatuses,
  WorkspacePlanFeatures
} from '../../workspaces/index.js'

describe('ensureWorkspaceRoleAndSessionFragment', () => {
  it('hides non existing workspaces behind a WorkspaceNoAccessError', async () => {
    const result = ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: async () => null,
      getWorkspaceRole: async () => {
        expect.fail()
      },
      getWorkspaceSsoProvider: async () => {
        expect.fail()
      },
      getWorkspaceSsoSession: async () => {
        expect.fail()
      }
    })({
      userId: cryptoRandomString({ length: 10 }),
      workspaceId: cryptoRandomString({ length: 10 })
    })
    await expect(result).resolves.toBeAuthErrorResult({
      code: WorkspaceNoAccessError.code
    })
  })
  it('returns WorkspaceNoAccessError if the user does not have a workspace role', async () => {
    const result = await ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => null,
      getWorkspaceSsoProvider: async () => {
        expect.fail()
      },
      getWorkspaceSsoSession: async () => {
        expect.fail()
      }
    })({
      userId: cryptoRandomString({ length: 10 }),
      workspaceId: cryptoRandomString({ length: 10 })
    })
    expect(result).toBeAuthErrorResult({
      code: WorkspaceNoAccessError.code
    })
  })
  it('returns ok w/o checking session if user is a workspace guest', async () => {
    const result = await ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => 'workspace:guest',
      getWorkspaceSsoProvider: async () => {
        expect.fail()
      },
      getWorkspaceSsoSession: async () => {
        expect.fail()
      }
    })({
      userId: cryptoRandomString({ length: 10 }),
      workspaceId: cryptoRandomString({ length: 10 })
    })
    expect(result).toBeAuthOKResult()
  })
  it('returns just(ok()) if user is a member and workspace has no SSO provider', async () => {
    const result = await ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => 'workspace:member',
      getWorkspaceSsoProvider: async () => null,
      getWorkspaceSsoSession: async () => {
        expect.fail()
      }
    })({
      userId: cryptoRandomString({ length: 10 }),
      workspaceId: cryptoRandomString({ length: 10 })
    })
    expect(result).toBeAuthOKResult()
  })
  it('returns WorkspaceSsoSessionInvalidError if user does not have an SSO session', async () => {
    const result = ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => 'workspace:member',
      getWorkspaceSsoProvider: async () => ({
        providerId: cryptoRandomString({ length: 10 })
      }),
      getWorkspaceSsoSession: async () => null
    })({
      userId: cryptoRandomString({ length: 10 }),
      workspaceId: cryptoRandomString({ length: 10 })
    })

    await expect(result).resolves.toBeAuthErrorResult({
      code: WorkspaceSsoSessionNoAccessError.code,
      payload: { workspaceSlug: 'bbb' }
    })
  })
  it('returns WorkspaceSsoSessionInvalidError if user has an expired sso session', async () => {
    const userId = cryptoRandomString({ length: 10 })
    const providerId = cryptoRandomString({ length: 10 })
    const workspaceId = cryptoRandomString({ length: 10 })

    const validUntil = new Date()
    validUntil.setDate(validUntil.getDate() - 1)

    const result = await ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => 'workspace:member',
      getWorkspaceSsoProvider: async () => ({
        providerId: cryptoRandomString({ length: 10 })
      }),
      getWorkspaceSsoSession: async () => ({ providerId, validUntil, userId })
    })({
      userId,
      workspaceId
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspaceSsoSessionNoAccessError.code,
      payload: { workspaceSlug: 'bbb' }
    })
  })
  it('returns true if user has a valid sso session', async () => {
    const userId = cryptoRandomString({ length: 10 })
    const providerId = cryptoRandomString({ length: 10 })
    const workspaceId = cryptoRandomString({ length: 10 })

    const validUntil = new Date()
    validUntil.setDate(validUntil.getDate() + 100)

    const result = await ensureWorkspaceRoleAndSessionFragment({
      getWorkspace: getWorkspaceFake({
        id: 'aaa',
        slug: 'bbb'
      }),
      getWorkspaceRole: async () => 'workspace:member',
      getWorkspaceSsoProvider: async () => ({
        providerId: cryptoRandomString({ length: 10 })
      }),
      getWorkspaceSsoSession: async () => ({ providerId, validUntil, userId })
    })({
      userId,
      workspaceId
    })
    expect(result).toBeAuthOKResult()
  })
})

describe('ensureWorkspacesEnabledFragment', () => {
  const buildSUT = (overrides?: OverridesOf<typeof ensureWorkspacesEnabledFragment>) =>
    ensureWorkspacesEnabledFragment({
      getEnv: async () =>
        parseFeatureFlags({
          FF_WORKSPACES_MODULE_ENABLED: 'true'
        }),
      ...overrides
    })

  it('returns ok when workspaces are enabled', async () => {
    const sut = buildSUT()
    const result = await sut({})
    expect(result).toBeOKResult()
  })

  it('returns err when workspaces are disabled', async () => {
    const sut = buildSUT({
      getEnv: async () =>
        parseFeatureFlags({
          FF_WORKSPACES_MODULE_ENABLED: 'false'
        })
    })
    const result = await sut({})
    expect(result).toBeAuthErrorResult({
      code: WorkspacesNotEnabledError.code
    })
  })
})

describe('ensureUserIsWorkspaceAdminFragment', () => {
  const buildEnsureUserIsWorkspaAdminFragment = (
    overrides?: Partial<Parameters<typeof ensureUserIsWorkspaceAdminFragment>[0]>
  ) => {
    const workspaceId = cryptoRandomString({ length: 9 })

    return ensureUserIsWorkspaceAdminFragment({
      getEnv: async () =>
        parseFeatureFlags({
          FF_WORKSPACES_MODULE_ENABLED: 'true'
        }),
      getServerRole: async () => Roles.Server.Admin,
      getWorkspace: getWorkspaceFake({
        id: workspaceId,
        slug: cryptoRandomString({ length: 9 })
      }),
      getWorkspaceRole: async () => Roles.Workspace.Admin,
      getWorkspaceSsoProvider: async () => null,
      getWorkspaceSsoSession: async () => null,
      getWorkspacePlan: getWorkspacePlanFake({ workspaceId }),
      ...overrides
    })
  }

  const getPolicyArgs = () => ({
    userId: cryptoRandomString({ length: 9 }),
    workspaceId: cryptoRandomString({ length: 9 })
  })
  it('returns error if workspaces is not enabled', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment({
      getEnv: async () => parseFeatureFlags({ FF_WORKSPACES_MODULE_ENABLED: 'false' })
    })

    const result = await policy({
      ...getPolicyArgs(),
      userId: undefined
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspacesNotEnabledError.code
    })
  })
  it('returns error if user is not logged in', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment()

    const result = await policy({
      ...getPolicyArgs(),
      userId: undefined
    })

    expect(result).toBeAuthErrorResult({
      code: ServerNoSessionError.code
    })
  })

  it('returns error if user is not found', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment({
      getServerRole: async () => null
    })

    const result = await policy(getPolicyArgs())

    expect(result).toBeAuthErrorResult({
      code: ServerNoAccessError.code
    })
  })

  it('returns error if user is a server guest', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment({
      getServerRole: async () => Roles.Server.Guest
    })

    const result = await policy(getPolicyArgs())

    expect(result).toBeAuthErrorResult({
      code: ServerNotEnoughPermissionsError.code
    })
  })

  it('returns error if workspace does not exist', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment({
      getWorkspace: async () => null
    })

    const result = await policy(getPolicyArgs())

    expect(result).toBeAuthErrorResult({
      code: WorkspaceNoAccessError.code
    })
  })

  it('returns error if user is not workspace admin', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment({
      getWorkspaceRole: async () => Roles.Workspace.Member
    })

    const result = await policy(getPolicyArgs())

    expect(result).toBeAuthErrorResult({
      code: WorkspaceNotEnoughPermissionsError.code
    })
  })

  it('returns ok if user is workspace admin', async () => {
    const policy = buildEnsureUserIsWorkspaAdminFragment()

    const result = await policy(getPolicyArgs())

    expect(result).toBeAuthOKResult()
  })
})

describe('ensureCanUseWorkspacePlanFeatureFragment', () => {
  const buildSUT = (
    overrides?: OverridesOf<typeof ensureCanUseWorkspacePlanFeatureFragment>
  ) =>
    ensureCanUseWorkspacePlanFeatureFragment({
      getEnv: getEnvFake({
        FF_WORKSPACES_MODULE_ENABLED: true,
        FF_SAVED_VIEWS_ENABLED: true
      }),
      getWorkspacePlan: getWorkspacePlanFake({
        name: PaidWorkspacePlans.Pro,
        status: PaidWorkspacePlanStatuses.Valid
      }),
      ...overrides
    })

  it('succeeds w/ valid workspace w/ feature access', async () => {
    const sut = buildSUT()

    const result = await sut({
      workspaceId: cryptoRandomString({ length: 10 }),
      feature: WorkspacePlanFeatures.HideSpeckleBranding
    })

    expect(result).toBeOKResult()
  })

  it('fails if workspaces disabled', async () => {
    const sut = buildSUT({
      getEnv: getEnvFake({
        FF_WORKSPACES_MODULE_ENABLED: false
      })
    })

    const result = await sut({
      workspaceId: cryptoRandomString({ length: 10 }),
      feature: WorkspacePlanFeatures.HideSpeckleBranding
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspacesNotEnabledError.code
    })
  })

  it('fails if workspace plan readonly', async () => {
    const sut = buildSUT({
      getWorkspacePlan: getWorkspacePlanFake({
        name: PaidWorkspacePlans.Pro,
        status: PaidWorkspacePlanStatuses.Canceled
      })
    })

    const result = await sut({
      workspaceId: cryptoRandomString({ length: 10 }),
      feature: WorkspacePlanFeatures.HideSpeckleBranding
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspaceReadOnlyError.code
    })
  })

  it('fails w/o plan', async () => {
    const sut = buildSUT({
      getWorkspacePlan: async () => null
    })

    const result = await sut({
      workspaceId: cryptoRandomString({ length: 10 }),
      feature: WorkspacePlanFeatures.HideSpeckleBranding
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspaceNoAccessError.code
    })
  })

  it('it fails if plan doesnt have access to feature', async () => {
    const sut = buildSUT({
      getWorkspacePlan: getWorkspacePlanFake({
        name: PaidWorkspacePlans.Team,
        status: PaidWorkspacePlanStatuses.Valid
      })
    })

    const result = await sut({
      workspaceId: cryptoRandomString({ length: 10 }),
      feature: WorkspacePlanFeatures.HideSpeckleBranding
    })

    expect(result).toBeAuthErrorResult({
      code: WorkspacePlanNoFeatureAccessError.code
    })
  })

  it('fails if the plan is gone before the last check', async () => {
    const result = await ensureCanUseWorkspacePlanFeatureFragment({
      getEnv: getEnvFake({ FF_WORKSPACES_MODULE_ENABLED: true }),
      getWorkspacePlan: goneAfter(1, getWorkspacePlanFake())
    })({ workspaceId: 'workspace-id', feature: WorkspacePlanFeatures.DomainSecurity })
    expect(result).toBeAuthErrorResult({ code: WorkspaceNoAccessError.code })
  })
})

const limits = {
  projectCount: 5,
  modelCount: 5,
  versionsHistory: null,
  commentHistory: null
}

describe('ensureWorkspaceProjectCanBeCreatedFragment', () => {
  type Overrides = OverridesOf<typeof ensureWorkspaceProjectCanBeCreatedFragment>
  const canCreate = (
    overrides?: Overrides,
    args: { userId?: string } = { userId: 'user-id' }
  ) =>
    ensureWorkspaceProjectCanBeCreatedFragment({
      getWorkspacePlan: getWorkspacePlanFake(),
      getWorkspaceSeat: async () => SeatTypes.Editor,
      getWorkspaceRole: async () => Roles.Workspace.Member,
      getWorkspaceLimits: async () => limits,
      getWorkspaceProjectCount: async () => 4,
      ...overrides
    })({ workspaceId: 'workspace-id', ...args })

  it('lets a member with a seat make the last project', async () => {
    expect(await canCreate()).toBeAuthOKResult()
  })

  it('has no limit if the plan has none', async () => {
    const result = await canCreate({
      getWorkspaceLimits: async () => ({ ...limits, projectCount: null }),
      getWorkspaceProjectCount: async () => 1000
    })
    expect(result).toBeAuthOKResult()
  })

  it.each<{ why: string; overrides: Overrides; code: AllAuthErrors['code'] }>([
    {
      why: 'the limit is reached',
      overrides: { getWorkspaceProjectCount: async () => 5 },
      code: WorkspaceLimitsReachedError.code
    },
    {
      why: 'the user is a guest',
      overrides: { getWorkspaceRole: async () => Roles.Workspace.Guest },
      code: WorkspaceNotEnoughPermissionsError.code
    },
    {
      why: 'the user has no editor seat',
      overrides: { getWorkspaceSeat: async () => SeatTypes.Viewer },
      code: WorkspaceNoEditorSeatError.code
    },
    {
      why: 'the workspace is read-only',
      overrides: { getWorkspacePlan: getWorkspacePlanFake({ status: 'canceled' }) },
      code: WorkspaceReadOnlyError.code
    },
    {
      why: 'there is no plan',
      overrides: { getWorkspacePlan: async () => null },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the plan is gone before the last check',
      overrides: { getWorkspacePlan: goneAfter(1, getWorkspacePlanFake()) },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the limits are unknown',
      overrides: { getWorkspaceLimits: async () => null },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the number of projects is unknown',
      overrides: { getWorkspaceProjectCount: async () => null },
      code: WorkspaceNoAccessError.code
    }
  ])('fails if $why', async ({ overrides, code }) => {
    expect(await canCreate(overrides)).toBeAuthErrorResult({ code })
  })

  it('looks only at the workspace if no user is given', async () => {
    const noUser: Overrides = {
      getWorkspaceRole: async () => null,
      getWorkspaceSeat: async () => null
    }
    expect(await canCreate(noUser, {})).toBeAuthOKResult()
    expect(
      await canCreate({ ...noUser, getWorkspaceProjectCount: async () => 5 }, {})
    ).toBeAuthErrorResult({ code: WorkspaceLimitsReachedError.code })
  })
})

describe('ensureModelCanBeCreatedFragment', () => {
  type Overrides = OverridesOf<typeof ensureModelCanBeCreatedFragment>
  const canCreate = (
    overrides?: Overrides,
    args?: { userId?: string; addedModelCount?: number; workspaceId?: string }
  ) =>
    ensureModelCanBeCreatedFragment({
      getEnv: getEnvFake({
        FF_WORKSPACES_MODULE_ENABLED: true,
        FF_PERSONAL_PROJECTS_LIMITS_ENABLED: true
      }),
      getProject: getProjectFake({ workspaceId: 'workspace-id' }),
      // Only this workspace has a plan
      getWorkspacePlan: async ({ workspaceId }) =>
        workspaceId === 'workspace-id' ? await getWorkspacePlanFake()() : null,
      getWorkspaceRole: async () => Roles.Workspace.Guest,
      getWorkspaceLimits: async () => limits,
      getWorkspaceModelCount: async () => 4,
      ...overrides
    })({ projectId: 'project-id', userId: 'user-id', ...args })

  it('lets anybody in the workspace add the last model', async () => {
    expect(await canCreate()).toBeAuthOKResult()
  })

  it('counts all models that are added together', async () => {
    const getWorkspaceModelCount = async () => 3
    expect(
      await canCreate({ getWorkspaceModelCount }, { addedModelCount: 2 })
    ).toBeAuthOKResult()
    expect(
      await canCreate({ getWorkspaceModelCount }, { addedModelCount: 3 })
    ).toBeAuthErrorResult({
      code: WorkspaceLimitsReachedError.code,
      payload: { limit: 'modelCount' }
    })
  })

  it('has no limit if the plan has none', async () => {
    const result = await canCreate({
      getWorkspaceLimits: async () => ({ ...limits, modelCount: null }),
      getWorkspaceModelCount: async () => 1000
    })
    expect(result).toBeAuthOKResult()
  })

  it.each<{ why: string; overrides: Overrides; code: AllAuthErrors['code'] }>([
    {
      why: 'the limit is reached',
      overrides: { getWorkspaceModelCount: async () => 5 },
      code: WorkspaceLimitsReachedError.code
    },
    {
      why: 'there is no such project',
      overrides: { getProject: async () => null },
      code: ProjectNotFoundError.code
    },
    {
      why: 'the user is not in the workspace',
      overrides: { getWorkspaceRole: async () => null },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the workspace is read-only',
      overrides: { getWorkspacePlan: getWorkspacePlanFake({ status: 'canceled' }) },
      code: WorkspaceReadOnlyError.code
    },
    {
      why: 'the plan is gone before the last check',
      overrides: { getWorkspacePlan: goneAfter(1, getWorkspacePlanFake()) },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the limits are unknown',
      overrides: { getWorkspaceLimits: async () => null },
      code: WorkspaceNoAccessError.code
    },
    {
      why: 'the number of models is unknown',
      overrides: { getWorkspaceModelCount: async () => null },
      code: WorkspaceNoAccessError.code
    }
  ])('fails if $why', async ({ overrides, code }) => {
    expect(await canCreate(overrides)).toBeAuthErrorResult({ code })
  })

  it('looks only at the workspace if no user is given', async () => {
    const result = await canCreate(
      { getWorkspaceRole: async () => null },
      { userId: undefined }
    )
    expect(result).toBeAuthOKResult()
  })

  it.each([null, 'another-workspace-id'])(
    'takes the workspace that a project from %s is about to move to',
    async (workspaceId) => {
      const getProject = getProjectFake({ workspaceId })
      expect(
        await canCreate({ getProject }, { workspaceId: 'workspace-id' })
      ).toBeAuthOKResult()
      expect(
        await canCreate({ getProject }, { workspaceId: 'another-workspace-id' })
      ).toBeAuthErrorResult({ code: WorkspaceNoAccessError.code })
    }
  )

  it.each([
    { where: 'outside a workspace', workspaceId: null, workspaces: true },
    { where: 'without workspaces', workspaceId: 'workspace-id', workspaces: false }
  ])(
    'limits personal projects only if the server does ($where)',
    async ({ workspaceId, workspaces }) => {
      const getProject = getProjectFake({ workspaceId })
      const withLimit = (limited: boolean) =>
        canCreate({
          getProject,
          getEnv: getEnvFake({
            FF_WORKSPACES_MODULE_ENABLED: workspaces,
            FF_PERSONAL_PROJECTS_LIMITS_ENABLED: limited
          })
        })

      expect(await withLimit(false)).toBeAuthOKResult()
      expect(await withLimit(true)).toBeAuthErrorResult({
        code: PersonalProjectsLimitedError.code
      })
    }
  )
})
