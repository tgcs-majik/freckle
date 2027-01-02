import type { GetAdminStreamsQueryVariables } from '@/modules/core/graph/generated/graphql'
import {
  GetAdminStreamsDocument,
  GetProjectMembersDocument,
  LeaveProjectDocument,
  OnUserProjectsUpdatedDocument,
  OnUserStreamAddedDocument,
  OnUserStreamRemovedDocument,
  TokenResourceIdentifierType,
  UpdateProjectRoleDocument,
  UserProjectsUpdatedMessageType
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer, testApolloSubscriptionServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import { mockAdminOverride } from '@/test/mocks/global'
import { createStreamInviteDirectly } from '@/test/speckle-helpers/inviteHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import {
  addToStream,
  createTestStream,
  getUserStreamRole
} from '@/test/speckle-helpers/streamHelper'
import type { StreamRoles } from '@speckle/shared'
import { expect } from 'chai'
import { range } from 'lodash-es'

describe('Members of a project @core', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const owner = buildBasicTestUser()
  const reviewer = buildBasicTestUser()
  const invited = buildBasicTestUser()
  let apollo: TestApolloServer

  before(async () => {
    await beforeEachContext()
    for (const user of [admin, owner, reviewer, invited]) await createTestUser(user)
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  const as = (user: BasicTestUser) => ({ authUserId: user.id })
  const createProject = async (overrides?: Partial<BasicTestStream>) =>
    await createTestStream(
      buildBasicTestProject({ isPublic: false, ...overrides }),
      owner
    )
  const changeRole = (
    { id: projectId }: BasicTestStream,
    user: BasicTestUser,
    role: StreamRoles | null,
    changedBy = owner
  ) =>
    apollo.execute(
      UpdateProjectRoleDocument,
      { input: { projectId, userId: user.id, role } },
      as(changedBy)
    )

  it('have a role there and on the server', async () => {
    const project = await createProject()
    await addToStream(project, admin, Roles.Stream.Reviewer)
    const { data } = await apollo.execute(
      GetProjectMembersDocument,
      { projectId: project.id },
      { assertNoErrors: true }
    )
    expect(data!.stream!.collaborators).to.have.deep.members([
      { id: owner.id, role: Roles.Stream.Owner, serverRole: Roles.Server.User },
      { id: admin.id, role: Roles.Stream.Reviewer, serverRole: Roles.Server.Admin }
    ])
  })

  it('can be invited, and only who is invited sees the secret of it', async () => {
    const project = await createProject({ name: 'House' })
    const { token } = await createStreamInviteDirectly(
      { user: invited, stream: project, role: Roles.Stream.Contributor },
      owner.id
    )
    const read = async (user: BasicTestUser) => {
      const { data } = await apollo.execute(
        GetProjectMembersDocument,
        { projectId: project.id },
        { ...as(user), assertNoErrors: true }
      )
      return data!.stream!.pendingCollaborators
    }

    const expected = {
      title: invited.name,
      role: Roles.Stream.Contributor,
      projectId: project.id,
      projectName: 'House',
      streamId: project.id,
      streamName: 'House',
      token: null,
      user: { id: invited.id },
      invitedBy: { id: owner.id }
    }
    expect(await read(owner)).to.deep.equal([expected])

    // Only owners see who is invited
    await addToStream(project, invited, Roles.Stream.Owner)
    expect(await read(invited)).to.deep.equal([{ ...expected, token }])
  })

  describe('with an owner among them', () => {
    const noOwner = 'A project needs at least one project owner'
    const override = mockAdminOverride()

    before(() => override.enable(true))
    after(() => override.disable())

    it('always keep one', async () => {
      const project = await createProject()
      await addToStream(project, reviewer, Roles.Stream.Reviewer)
      const leave = () => apollo.execute(LeaveProjectDocument, { id: project.id })
      const roleOf = async ({ id }: BasicTestUser) =>
        await getUserStreamRole(id, project.id)

      // Who may manage each project cannot break one either
      for (const role of [Roles.Stream.Reviewer, null])
        expect(await changeRole(project, owner, role, admin)).to.haveGraphQLErrors(
          noOwner
        )
      expect(await leave()).to.haveGraphQLErrors('As the last owner of the project')
      expect(await roleOf(owner)).to.equal(Roles.Stream.Owner)

      expect(
        await changeRole(project, reviewer, Roles.Stream.Owner)
      ).to.not.haveGraphQLErrors()
      expect(await leave()).to.not.haveGraphQLErrors()
      expect(await roleOf(owner)).to.be.null
      expect(await roleOf(reviewer)).to.equal(Roles.Stream.Owner)
    })
  })

  it('stay as they are if somebody is removed who is none', async () => {
    const project = await createProject()
    expect(await changeRole(project, reviewer, null)).to.not.haveGraphQLErrors()
    expect(await getUserStreamRole(owner.id, project.id)).to.equal(Roles.Stream.Owner)
  })

  it('hear only of projects that their token is for', async () => {
    const own = await createProject()
    const other = await createProject()
    const server = await testApolloSubscriptionServer()
    try {
      const client = await server.buildClient({
        authUserId: reviewer.id,
        limitResources: [{ id: own.id, type: TokenResourceIdentifierType.Project }]
      })
      const heard: [string, string | undefined][] = []
      const added = await client.subscribe(
        OnUserStreamAddedDocument,
        {},
        ({ data }) => {
          heard.push(['added', data?.userStreamAdded?.id as string])
        }
      )
      const removed = await client.subscribe(
        OnUserStreamRemovedDocument,
        {},
        ({ data }) => {
          heard.push(['removed', data?.userStreamRemoved?.id as string])
        }
      )
      const updated = await client.subscribe(
        OnUserProjectsUpdatedDocument,
        {},
        ({ data }) => {
          const { type, id } = data!.userProjectsUpdated
          heard.push([type, id])
        }
      )
      await client.waitForReadiness()

      for (const project of [other, own])
        await addToStream(project, reviewer, Roles.Stream.Reviewer)
      for (const project of [other, own])
        expect(await changeRole(project, reviewer, null)).to.not.haveGraphQLErrors()

      // News of the other project would have come before these
      const timeout = 5000
      await added.waitForMessage({ timeout })
      await removed.waitForMessage({ timeout })
      await updated.waitForMessage({
        timeout,
        predicate: ({ data }) =>
          data?.userProjectsUpdated.type === UserProjectsUpdatedMessageType.Removed
      })
      expect(heard).to.have.deep.members([
        ['added', own.id],
        ['ADDED', own.id],
        ['removed', own.id],
        ['REMOVED', own.id]
      ])
    } finally {
      server.quit()
    }
  })

  describe('who manage the server', () => {
    const list = (args: GetAdminStreamsQueryVariables) =>
      apollo.execute(GetAdminStreamsDocument, args, as(admin))

    before(async () => {
      for (const i of range(3)) await createProject({ name: `Tower ${i}` })
      await createProject({ name: 'Open tower', isPublic: true })
    })

    it('can list every project, some at a time', async () => {
      const names = async (args: GetAdminStreamsQueryVariables) => {
        const res = await list({ query: 'tower', orderBy: 'name,asc', ...args })
        expect(res).to.not.haveGraphQLErrors()
        const { totalCount, items } = res.data!.adminStreams!
        return { totalCount, names: items!.map(({ name }) => name) }
      }
      expect(await names({ limit: 2 })).to.deep.equal({
        totalCount: 4,
        names: ['Open tower', 'Tower 0']
      })
      expect(await names({ limit: 2, offset: 2 })).to.deep.equal({
        totalCount: 4,
        names: ['Tower 1', 'Tower 2']
      })
      expect(await names({ visibility: 'public' })).to.deep.equal({
        totalCount: 1,
        names: ['Open tower']
      })
      expect(await names({ query: 'bridge' })).to.deep.equal({
        totalCount: 0,
        names: []
      })
    })

    it('cannot ask for too many, or for a visibility that does not exist', async () => {
      expect(await list({ limit: 51 })).to.haveGraphQLErrors(
        'Cannot return more than 50 items at a time.'
      )
      expect(await list({ visibility: 'secret' })).to.haveGraphQLErrors(
        'Stream visibility should be'
      )
    })
  })
})
