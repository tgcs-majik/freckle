import { hasWorkspaceRole } from '@/modules/workspacesCore/graph/directives/hasWorkspaceRole'
import { ForbiddenError } from '@/modules/shared/errors'
import type { AuthorizeResolver } from '@/modules/shared/domain/operations'
import { makeExecutableSchema } from '@graphql-tools/schema'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'
import { graphql } from 'graphql'

type AuthorizeCall = Parameters<AuthorizeResolver>

const resourceAccessRules = [{ id: 'workspace-1', type: 'workspace' }]

const workspace = {
  id: 'workspace-1',
  open: 'open',
  adminOnly: 'for admins',
  memberOnly: 'for members',
  guestOnly: 'for guests',
  adminOnlyDefaultResolved: 'for admins too'
}

const buildSchema = (authorizeResolver: AuthorizeResolver, resolved: string[]) => {
  /** Resolves a field of the workspace above and records that its resolver ran */
  const recorded = (field: keyof typeof workspace) => (parent: typeof workspace) => {
    resolved.push(field)
    return parent[field]
  }

  const { typeDefs, schemaTransformer } = hasWorkspaceRole({ authorizeResolver })
  return schemaTransformer(
    makeExecutableSchema({
      typeDefs: [
        typeDefs,
        `
          type Workspace {
            id: ID
            open: String
            adminOnly: String @hasWorkspaceRole(role: ADMIN)
            memberOnly: String @hasWorkspaceRole(role: MEMBER)
            guestOnly: String @hasWorkspaceRole(role: GUEST)
            adminOnlyDefaultResolved: String @hasWorkspaceRole(role: ADMIN)
            memberOnlyWithArgs(name: String!): String @hasWorkspaceRole(role: MEMBER)
          }

          type WorkspaceProjectMutations {
            updateRole: String @hasWorkspaceRole(role: MEMBER)
          }

          type Project {
            id: ID
            adminOnly: String @hasWorkspaceRole(role: ADMIN)
          }

          type Query {
            workspace: Workspace
            workspaceWithoutId: Workspace
            project: Project
            workspaceProjectMutations: WorkspaceProjectMutations
            notAWorkspaceField: String @hasWorkspaceRole(role: ADMIN)
            invitedAs(role: WorkspaceRole!): WorkspaceRole!
          }
        `
      ],
      resolvers: {
        Workspace: {
          adminOnly: recorded('adminOnly'),
          memberOnly: recorded('memberOnly'),
          guestOnly: recorded('guestOnly'),
          memberOnlyWithArgs: (_parent: unknown, args: { name: string }) =>
            `for members asking for ${args.name}`
        },
        Query: {
          workspace: () => workspace,
          workspaceWithoutId: () => ({ ...workspace, id: undefined }),
          project: () => ({ id: 'project-1', adminOnly: 'project field' }),
          workspaceProjectMutations: () => ({ updateRole: 'role updated' }),
          notAWorkspaceField: () => 'not a workspace field',
          invitedAs: (_parent: unknown, args: { role: string }) => args.role
        }
      }
    })
  )
}

const run = async (params: {
  query: string
  userId?: string
  authorizeResolver?: AuthorizeResolver
}) => {
  const calls: AuthorizeCall[] = []
  const resolved: string[] = []
  const authorizeResolver: AuthorizeResolver = async (...args) => {
    calls.push(args)
    await params.authorizeResolver?.(...args)
  }

  const result = await graphql({
    schema: buildSchema(authorizeResolver, resolved),
    source: params.query,
    contextValue: { userId: params.userId, resourceAccessRules }
  })

  return { result, calls, resolved }
}

describe('@hasWorkspaceRole directive', () => {
  const roleCases = [
    { field: 'adminOnly', value: 'for admins', role: Roles.Workspace.Admin },
    { field: 'memberOnly', value: 'for members', role: Roles.Workspace.Member },
    { field: 'guestOnly', value: 'for guests', role: Roles.Workspace.Guest }
  ]

  roleCases.forEach(({ field, value, role }) => {
    it(`resolves ${field} after checking the ${role} role on its workspace`, async () => {
      const { result, calls, resolved } = await run({
        query: `{ workspace { ${field} } }`,
        userId: 'user-1'
      })

      expect(result.errors).to.be.undefined
      expect(result.data).to.deep.equal({ workspace: { [field]: value } })
      expect(calls).to.deep.equal([
        ['user-1', 'workspace-1', role, resourceAccessRules]
      ])
      expect(resolved).to.deep.equal([field])
    })
  })

  it('checks every guarded field of one request with its own role', async () => {
    const { result, calls, resolved } = await run({
      query: '{ workspace { adminOnly guestOnly } }',
      userId: 'user-1'
    })

    expect(result.errors).to.be.undefined
    expect(calls).to.have.deep.members([
      ['user-1', 'workspace-1', Roles.Workspace.Admin, resourceAccessRules],
      ['user-1', 'workspace-1', Roles.Workspace.Guest, resourceAccessRules]
    ])
    expect(resolved).to.have.members(['adminOnly', 'guestOnly'])
  })

  it('passes the field arguments on to the resolver', async () => {
    const { result, calls } = await run({
      query: '{ workspace { memberOnlyWithArgs(name: "sso") } }',
      userId: 'user-1'
    })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({
      workspace: { memberOnlyWithArgs: 'for members asking for sso' }
    })
    expect(calls).to.deep.equal([
      ['user-1', 'workspace-1', Roles.Workspace.Member, resourceAccessRules]
    ])
  })

  it('guards a field that has no resolver of its own', async () => {
    const allowed = await run({
      query: '{ workspace { adminOnlyDefaultResolved } }',
      userId: 'user-1'
    })

    expect(allowed.result.errors).to.be.undefined
    expect(allowed.result.data).to.deep.equal({
      workspace: { adminOnlyDefaultResolved: 'for admins too' }
    })
    expect(allowed.calls).to.deep.equal([
      ['user-1', 'workspace-1', Roles.Workspace.Admin, resourceAccessRules]
    ])

    const refused = await run({ query: '{ workspace { adminOnlyDefaultResolved } }' })

    expect(refused.result.data).to.deep.equal({
      workspace: { adminOnlyDefaultResolved: null }
    })
    expect(refused.result.errors).to.have.length(1)
  })

  it('does not resolve the field when the role check fails', async () => {
    const { result, resolved } = await run({
      query: '{ workspace { open adminOnly } }',
      userId: 'user-1',
      authorizeResolver: async () => {
        throw new ForbiddenError('You are not authorized to access this resource.')
      }
    })

    expect(result.data).to.deep.equal({ workspace: { open: 'open', adminOnly: null } })
    expect(result.errors).to.have.length(1)
    expect(result.errors![0].originalError).to.be.instanceOf(ForbiddenError)
    expect(result.errors![0].message).to.equal(
      'You are not authorized to access this resource.'
    )
    expect(resolved).to.deep.equal([])
  })

  it('does not resolve the field for an unauthenticated request', async () => {
    const { result, calls, resolved } = await run({
      query: '{ workspace { adminOnly } }'
    })

    expect(result.data).to.deep.equal({ workspace: { adminOnly: null } })
    expect(result.errors).to.have.length(1)
    expect(result.errors![0].originalError).to.be.instanceOf(ForbiddenError)
    expect(result.errors![0].message).to.equal(
      'User must be authenticated to access this data'
    )
    expect(calls).to.deep.equal([])
    expect(resolved).to.deep.equal([])
  })

  it('does not resolve the field of a workspace that has no id', async () => {
    const { result, calls, resolved } = await run({
      query: '{ workspaceWithoutId { adminOnly } }',
      userId: 'user-1'
    })

    expect(result.data).to.deep.equal({ workspaceWithoutId: { adminOnly: null } })
    expect(result.errors).to.have.length(1)
    expect(result.errors![0].originalError).to.be.instanceOf(ForbiddenError)
    expect(result.errors![0].message).to.equal(
      'Unexpected access of unidentifiable workspace'
    )
    expect(calls).to.deep.equal([])
    expect(resolved).to.deep.equal([])
  })

  it('leaves fields without the directive alone', async () => {
    const { result, calls } = await run({ query: '{ workspace { open } }' })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ workspace: { open: 'open' } })
    expect(calls).to.deep.equal([])
  })

  it('runs no check on a field of another type', async () => {
    const { result, calls } = await run({ query: '{ project { adminOnly } }' })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ project: { adminOnly: 'project field' } })
    expect(calls).to.deep.equal([])
  })

  it('runs no check on a type whose name only starts with Workspace', async () => {
    const { result, calls } = await run({
      query: '{ workspaceProjectMutations { updateRole } }'
    })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({
      workspaceProjectMutations: { updateRole: 'role updated' }
    })
    expect(calls).to.deep.equal([])
  })

  it('runs no check on a root field', async () => {
    const { result, calls } = await run({ query: '{ notAWorkspaceField }' })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ notAWorkspaceField: 'not a workspace field' })
    expect(calls).to.deep.equal([])
  })

  it('defines the WorkspaceRole enum the workspace typedefs use', async () => {
    const { result } = await run({
      query:
        '{ a: invitedAs(role: ADMIN) m: invitedAs(role: MEMBER) g: invitedAs(role: GUEST) }'
    })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ a: 'ADMIN', m: 'MEMBER', g: 'GUEST' })
  })
})
