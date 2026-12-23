import { hasWorkspaceRole } from '@/modules/workspacesCore/graph/directives/hasWorkspaceRole'
import { ForbiddenError } from '@/modules/shared/errors'
import type { AuthorizeResolver } from '@/modules/shared/domain/operations'
import { makeExecutableSchema } from '@graphql-tools/schema'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'
import { graphql } from 'graphql'

type AuthorizeCall = Parameters<AuthorizeResolver>

const resourceAccessRules = [{ id: 'workspace-1', type: 'workspace' }]

const buildSchema = (authorizeResolver: AuthorizeResolver) => {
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
          }

          type Query {
            workspace: Workspace
            workspaceWithoutId: Workspace
            notAWorkspaceField: String @hasWorkspaceRole(role: ADMIN)
            invitedAs(role: WorkspaceRole!): WorkspaceRole!
          }
        `
      ],
      resolvers: {
        Query: {
          workspace: () => ({
            id: 'workspace-1',
            open: 'open',
            adminOnly: 'for admins',
            memberOnly: 'for members',
            guestOnly: 'for guests'
          }),
          workspaceWithoutId: () => ({ adminOnly: 'for admins' }),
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
  const authorizeResolver: AuthorizeResolver = async (...args) => {
    calls.push(args)
    await params.authorizeResolver?.(...args)
  }

  const result = await graphql({
    schema: buildSchema(authorizeResolver),
    source: params.query,
    contextValue: { userId: params.userId, resourceAccessRules }
  })

  return { result, calls }
}

describe('@hasWorkspaceRole directive', () => {
  it('resolves the field when the user has the required workspace role', async () => {
    const { result, calls } = await run({
      query: '{ workspace { adminOnly } }',
      userId: 'user-1'
    })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ workspace: { adminOnly: 'for admins' } })
    expect(calls).to.deep.equal([
      ['user-1', 'workspace-1', Roles.Workspace.Admin, resourceAccessRules]
    ])
  })

  it('checks the role each field asks for', async () => {
    const { result, calls } = await run({
      query: '{ workspace { memberOnly guestOnly } }',
      userId: 'user-1'
    })

    expect(result.errors).to.be.undefined
    expect(calls.map((call) => call[2])).to.have.members([
      Roles.Workspace.Member,
      Roles.Workspace.Guest
    ])
  })

  it('does not resolve the field when the role check fails', async () => {
    const { result } = await run({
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
  })

  it('does not resolve the field for an unauthenticated request', async () => {
    const { result, calls } = await run({ query: '{ workspace { adminOnly } }' })

    expect(result.data).to.deep.equal({ workspace: { adminOnly: null } })
    expect(result.errors).to.have.length(1)
    expect(result.errors![0].originalError).to.be.instanceOf(ForbiddenError)
    expect(result.errors![0].message).to.equal(
      'User must be authenticated to access this data'
    )
    expect(calls).to.deep.equal([])
  })

  it('does not resolve the field of a workspace that has no id', async () => {
    const { result, calls } = await run({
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
  })

  it('leaves fields without the directive alone', async () => {
    const { result, calls } = await run({ query: '{ workspace { open } }' })

    expect(result.errors).to.be.undefined
    expect(result.data).to.deep.equal({ workspace: { open: 'open' } })
    expect(calls).to.deep.equal([])
  })

  it('runs no check on a field whose parent is not a Workspace', async () => {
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
