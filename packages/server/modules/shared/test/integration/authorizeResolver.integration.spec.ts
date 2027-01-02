import { ProjectRecordVisibility as Visibility } from '@/modules/core/helpers/types'
import { streamWritePermissionsPipelineFactory } from '@/modules/shared/authz'
import { ContextError, ForbiddenError, NotFoundError } from '@/modules/shared/errors'
import { authorizeResolverFactory } from '@/modules/shared/services/auth'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { Roles, Scopes } from '@speckle/shared'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { OperationTypeNode } from 'graphql'

type Deps = Parameters<typeof authorizeResolverFactory>[0]

const roles = [
  { name: Roles.Stream.Reviewer, resourceTarget: 'streams', weight: 100 },
  { name: Roles.Stream.Contributor, resourceTarget: 'streams', weight: 500 },
  { name: Roles.Stream.Owner, resourceTarget: 'streams', weight: 1000 },
  { name: Roles.Workspace.Member, resourceTarget: 'workspaces', weight: 100 },
  { name: Roles.Workspace.Admin, resourceTarget: 'workspaces', weight: 1000 }
]

describe('Rights of a user @shared', () => {
  /** Asks for a role with this data, and tells for which workspaces an event was sent */
  const authorize = async (
    role: string,
    data: {
      project?: { visibility: string; workspaceId: string | null }
      ownRole?: string
      workspaceRole?: string
      isAdmin?: boolean
      userId?: string | null
      operation?: OperationTypeNode
    }
  ) => {
    const events: unknown[] = []
    const { project, ownRole, workspaceRole, isAdmin, userId = 'ann', operation } = data
    await authorizeResolverFactory({
      getRoles: async () => roles,
      adminOverrideEnabled: () => !!isAdmin,
      getUserServerRole: async () => Roles.Server.Admin,
      getStream: async () => project,
      getUserAclRole: async () => ownRole,
      getWorkspaceRoleAndSeat: async () =>
        workspaceRole ? { role: { role: workspaceRole } } : undefined,
      emitWorkspaceEvent: async ({ payload }: { payload: unknown }) =>
        events.push(payload)
    } as unknown as Deps)(userId, 'resource', role as never, null, operation)
    return events
  }

  const inWorkspace = (visibility: string) => ({ visibility, workspaceId: 'office' })
  const refuse = async (...args: Parameters<typeof authorize>) => {
    const error = await expectToThrow(() => authorize(...args))
    expect(error).to.be.instanceOf(ForbiddenError)
    return error.message
  }

  it('come from the role in the workspace for its projects', async () => {
    for (const [workspaceRole, visibility, role] of [
      [Roles.Workspace.Admin, Visibility.Private, Roles.Stream.Owner],
      [Roles.Workspace.Member, Visibility.Workspace, Roles.Stream.Reviewer]
    ]) {
      const project = inWorkspace(visibility)
      expect(await authorize(role, { project, workspaceRole })).to.deep.equal([
        { workspaceId: 'office', userId: 'ann' }
      ])
    }
  })

  it('do not come from a role in the workspace that is too low', async () => {
    for (const [workspaceRole, visibility, role] of [
      [Roles.Workspace.Member, Visibility.Private, Roles.Stream.Reviewer],
      [Roles.Workspace.Member, Visibility.Workspace, Roles.Stream.Contributor],
      [Roles.Workspace.Guest, Visibility.Workspace, Roles.Stream.Reviewer],
      [undefined, Visibility.Workspace, Roles.Stream.Reviewer]
    ]) {
      const message = await refuse(role!, {
        project: inWorkspace(visibility!),
        workspaceRole
      })
      expect(message).to.match(/^You are not authorized/)
    }
  })

  it('can be for the workspace itself', async () => {
    const ownRole = Roles.Workspace.Member
    expect(await authorize(Roles.Workspace.Member, { ownRole })).to.deep.equal([
      { workspaceId: 'resource', userId: 'ann' }
    ])
    await refuse(Roles.Workspace.Admin, { ownRole })
    await refuse(Roles.Workspace.Member, {})
    await refuse(Roles.Workspace.Member, { ownRole, userId: null })
  })

  it('let an admin see everything and change nothing, if the server allows that', async () => {
    const project = { visibility: Visibility.Private, workspaceId: null }
    await authorize(Roles.Stream.Owner, { project, isAdmin: true })
    await authorize(Roles.Stream.Owner, {
      project,
      isAdmin: true,
      operation: OperationTypeNode.QUERY
    })
    await refuse(Roles.Stream.Owner, {
      project,
      isAdmin: true,
      operation: OperationTypeNode.MUTATION
    })
  })

  describe('in a request for a file', () => {
    /** The check of the rules for projects, which is the last one */
    const check = async (params: { streamId?: string }, userId = 'ann') => {
      const pipeline = streamWritePermissionsPipelineFactory({
        getStream: async () => undefined
      })
      const { authResult } = await pipeline.at(-1)!({
        context: { auth: true, userId, scopes: [Scopes.Streams.Write] },
        authResult: { authorized: false },
        params
      })
      return authResult
    }

    it('need a project', async () => {
      const result = await check({})
      expect(result).to.have.property('authorized', false)
      expect(result).to.have.property('error').instanceOf(ContextError)
    })

    it('end when the project is deleted meanwhile', async () => {
      const streamId = cryptoRandomString({ length: 10 })
      const { id } = await createTestUser(buildBasicTestUser())
      const result = await check({ streamId }, id)

      expect(result).to.include({ authorized: false, fatal: true })
      expect(result).to.have.property('error').instanceOf(NotFoundError)
    })
  })
})
