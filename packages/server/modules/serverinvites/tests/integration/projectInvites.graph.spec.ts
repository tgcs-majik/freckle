import { db } from '@/db/knex'
import { ServerInvites } from '@/modules/core/dbSchema'
import type { ProjectInviteCreateInput } from '@/modules/core/graph/generated/graphql'
import {
  BatchCreateProjectInvitesDocument,
  BatchCreateServerInviteDocument,
  BatchCreateStreamInviteDocument,
  CancelProjectInviteDocument,
  CreateProjectInviteDocument,
  DeleteInviteDocument,
  GetProjectInviteDocument,
  GetProjectInvitedTeamDocument,
  GetServerInviteByTokenDocument,
  ResendInviteDocument,
  UseProjectInviteDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { createRandomEmail } from '@/modules/core/helpers/testHelpers'
import { updateServerInfoFactory } from '@/modules/core/repositories/server'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { ServerInviteLimit } from '@/modules/serverinvites/domain/constants'
import {
  InviteCreateValidationError,
  InviteFinalizedForNewEmail,
  InviteFinalizingError,
  InviteNotFoundError
} from '@/modules/serverinvites/errors'
import { buildUserTarget } from '@/modules/serverinvites/helpers/core'
import { ForbiddenError } from '@/modules/shared/errors'
import { getFeatureFlags } from '@/modules/shared/helpers/envHelper'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import {
  captureCreatedInvite,
  createServerInviteDirectly
} from '@/test/speckle-helpers/inviteHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import {
  addToStream,
  createTestStream,
  getUserStreamRole,
  leaveStream
} from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { range } from 'lodash-es'

const updateServerInfo = updateServerInfoFactory({ db })
const { FF_PERSONAL_PROJECTS_LIMITS_ENABLED } = getFeatureFlags()

// With limits, nobody can be invited to a personal project
const describeWithoutLimits = FF_PERSONAL_PROJECTS_LIMITS_ENABLED
  ? describe.skip
  : describe

describeWithoutLimits('Invitations to a project @serverinvites', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const owner = buildBasicTestUser()
  const contributor = buildBasicTestUser()
  const invitee = buildBasicTestUser({ name: 'Ada' })
  const stranger = buildBasicTestUser()
  const guest = buildBasicTestUser({ role: Roles.Server.Guest })
  let apollo: TestApolloServer
  let project: BasicTestStream
  let projectOfStranger: BasicTestStream

  before(async () => {
    await beforeEachContext()
    // The first users of a server become administrators
    await createTestUser(admin)
    await createTestUsers([owner, contributor, invitee, stranger])
    await updateServerInfo({ guestModeEnabled: true })
    await createTestUser(guest)
    await updateServerInfo({ guestModeEnabled: false })
    apollo = await testApolloServer()
    projectOfStranger = await createTestStream(buildBasicTestProject(), stranger)
  })

  beforeEach(async () => {
    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    await addToStream(project, contributor, Roles.Stream.Contributor)
  })

  const as = (user: BasicTestUser | null) => ({ authUserId: user?.id ?? null })
  const onlyFor = (id: string) => ({
    context: { resourceAccessRules: [{ id, type: 'project' as const }] }
  })

  const create = async (input: ProjectInviteCreateInput, user = owner) =>
    await apollo.execute(
      CreateProjectInviteDocument,
      { projectId: project.id, input },
      as(user)
    )
  const invite = async (input: ProjectInviteCreateInput) =>
    await captureCreatedInvite(async () => {
      expect(await create(input)).to.not.haveGraphQLErrors()
    })
  const use = async (
    user: BasicTestUser,
    token: string,
    accept = true,
    options: Partial<ReturnType<typeof onlyFor>> = {}
  ) =>
    await apollo.execute(
      UseProjectInviteDocument,
      { input: { projectId: project.id, token, accept } },
      { ...as(user), ...options }
    )
  const cancel = async (
    user: BasicTestUser,
    inviteId: string,
    projectId = project.id
  ) =>
    await apollo.execute(CancelProjectInviteDocument, { projectId, inviteId }, as(user))

  const team = async () => {
    const res = await apollo.execute(
      GetProjectInvitedTeamDocument,
      { projectId: project.id },
      { ...as(owner), assertNoErrors: true }
    )
    return res.data!.project.invitedTeam!
  }
  const find = async (user: BasicTestUser | null, token?: string) => {
    const res = await apollo.execute(
      GetProjectInviteDocument,
      { projectId: project.id, token },
      { ...as(user), assertNoErrors: true }
    )
    return res.data!.projectInvite
  }
  const findByToken = async (token?: string) => {
    const res = await apollo.execute(
      GetServerInviteByTokenDocument,
      { token },
      { ...as(null), assertNoErrors: true }
    )
    return res.data!.serverInviteByToken
  }

  it('bring a user into the project', async () => {
    const { id, token } = await invite({
      userId: invitee.id,
      role: Roles.Stream.Reviewer
    })
    const expected = {
      inviteId: id,
      title: 'Ada',
      role: Roles.Stream.Reviewer,
      user: { id: invitee.id }
    }
    expect(await team()).to.deep.equal([expected])
    expect(await find(invitee)).to.deep.equal({
      ...expected,
      invitedBy: { id: owner.id }
    })
    expect(await find(stranger)).to.be.null
    expect(await findByToken(token)).to.be.null

    const res = await use(invitee, token)
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.projectMutations.invites.use).to.be.true
    expect(await getUserStreamRole(invitee.id, project.id)).to.equal(
      Roles.Stream.Reviewer
    )
    expect(await team()).to.deep.equal([])
    expect(await use(invitee, token)).to.haveGraphQLErrors({
      code: InviteNotFoundError.code
    })
  })

  it('can go to somebody who is not on the server yet', async () => {
    const email = createRandomEmail().toLowerCase()
    const { id, token } = await invite({ email: email.toUpperCase() })
    expect(await team()).to.deep.equal([
      { inviteId: id, title: email, role: Roles.Stream.Contributor, user: null }
    ])
    expect(await findByToken(token)).to.deep.equal({
      id,
      email,
      invitedBy: { id: owner.id }
    })
    expect(await findByToken('another')).to.be.null
    expect(await findByToken()).to.be.null

    expect(await use(invitee, token)).to.haveGraphQLErrors({
      code: InviteFinalizedForNewEmail.code
    })
    expect(await getUserStreamRole(invitee.id, project.id)).to.be.null
    expect(await team()).to.have.length(1)
  })

  it('can be declined', async () => {
    const { token } = await invite({ userId: invitee.id })
    expect(await use(invitee, token, false)).to.not.haveGraphQLErrors()
    expect(await team()).to.deep.equal([])
    expect(await getUserStreamRole(invitee.id, project.id)).to.be.null
  })

  it('are only for the one who is invited, and for who still has no access', async () => {
    const { token } = await invite({ userId: invitee.id })
    expect(await use(stranger, token)).to.haveGraphQLErrors({
      code: InviteFinalizingError.code,
      message: 'Attempted to finalize mismatched invite'
    })
    expect(await use(invitee, token, true, onlyFor('another'))).to.haveGraphQLErrors({
      code: InviteFinalizingError.code,
      message: 'You are not allowed to process an invite for this project'
    })
    expect(await getUserStreamRole(invitee.id, project.id)).to.be.null
    expect(
      await use(invitee, token, true, onlyFor(project.id))
    ).to.not.haveGraphQLErrors()
  })

  it('are worth nothing when the inviter has left', async () => {
    const { token } = await invite({ userId: invitee.id })
    await addToStream(project, stranger, Roles.Stream.Owner)
    await leaveStream(project, owner)
    expect(await use(invitee, token)).to.haveGraphQLErrors({
      code: InviteFinalizingError.code,
      message: "Inviter doesn't have owner access to the project"
    })
    expect(await getUserStreamRole(invitee.id, project.id)).to.be.null
  })

  it('can be canceled by an owner of the project only', async () => {
    const { id } = await invite({ userId: invitee.id })
    for (const user of [contributor, invitee, stranger]) {
      expect(await cancel(user, id)).to.haveGraphQLErrors({
        code: ForbiddenError.code
      })
    }
    expect(await cancel(stranger, id, projectOfStranger.id)).to.haveGraphQLErrors({
      code: InviteFinalizingError.code,
      message: 'does not own'
    })
    expect(await team()).to.have.length(1)

    expect(await cancel(owner, id)).to.not.haveGraphQLErrors()
    expect(await team()).to.deep.equal([])
    expect(await cancel(owner, id)).to.haveGraphQLErrors({
      code: InviteNotFoundError.code
    })
  })

  it('must make sense', async () => {
    const email = createRandomEmail()
    const cases: [ProjectInviteCreateInput, string][] = [
      [{}, 'Either email or userId must be specified'],
      [{ userId: 'nobody' }, 'Attempting to invite an invalid user'],
      [{ userId: contributor.id }, 'already a collaborator'],
      [{ userId: invitee.id, role: 'king' }, 'Unexpected project invite role'],
      [
        { userId: guest.id, role: Roles.Stream.Owner },
        'Guest users cannot be owners of projects'
      ],
      [{ email, serverRole: 'king' }, 'Invalid server role specified'],
      [
        { email, serverRole: Roles.Server.Admin },
        'Only server admins can assign the admin server role'
      ],
      [
        { email, serverRole: Roles.Server.Guest },
        'Guest mode is not enabled on this server'
      ]
    ]
    for (const [input, message] of cases) {
      expect(await create(input), message).to.haveGraphQLErrors({
        code: InviteCreateValidationError.code,
        message
      })
    }
    expect(await team()).to.deep.equal([])
  })

  it('can only be made by an owner, with a token for the project', async () => {
    const input = { userId: invitee.id }
    for (const user of [contributor, stranger, guest]) {
      const batch = await apollo.execute(
        BatchCreateProjectInvitesDocument,
        { projectId: project.id, input: [input] },
        as(user)
      )
      for (const res of [await create(input, user), batch]) {
        expect(res).to.haveGraphQLErrors({ code: ForbiddenError.code })
      }
    }
    const params = { projectId: project.id, input }
    const options = { ...as(owner), ...onlyFor('another') }
    for (const res of [
      await apollo.execute(CreateProjectInviteDocument, params, options),
      await apollo.execute(
        BatchCreateProjectInvitesDocument,
        { ...params, input: [input] },
        options
      ),
      await apollo.execute(
        CancelProjectInviteDocument,
        { ...params, inviteId: 'a' },
        options
      )
    ]) {
      expect(res).to.haveGraphQLErrors({ code: ForbiddenError.code })
    }
    expect(await team()).to.deep.equal([])
  })

  it('can be made many at once', async () => {
    const emails = range(12).map(() => createRandomEmail().toLowerCase())
    const res = await apollo.execute(
      BatchCreateProjectInvitesDocument,
      { projectId: project.id, input: emails.map((email) => ({ email })) },
      { ...as(owner), assertNoErrors: true }
    )
    expect(res.data!.projectMutations.invites.batchCreate.id).to.equal(project.id)
    expect((await team()).map(({ title }) => title)).to.have.members(emails)
  })

  it('have a limit, and need somebody to go to', async () => {
    const tooMany = range(ServerInviteLimit + 1).map(() => ({
      email: createRandomEmail()
    }))
    for (const res of [
      await apollo.execute(
        BatchCreateProjectInvitesDocument,
        { projectId: project.id, input: tooMany },
        as(owner)
      ),
      await apollo.execute(
        BatchCreateServerInviteDocument,
        { input: tooMany },
        as(owner)
      ),
      await apollo.execute(
        BatchCreateStreamInviteDocument,
        { input: [{ streamId: project.id }] },
        as(admin)
      )
    ]) {
      expect(res).to.haveGraphQLErrors({ code: InviteCreateValidationError.code })
    }
    expect(await team()).to.deep.equal([])
  })

  it('must exist to be sent again or deleted', async () => {
    const params = { inviteId: 'nothing' }
    expect(
      await apollo.execute(ResendInviteDocument, params, as(admin))
    ).to.haveGraphQLErrors({ code: InviteCreateValidationError.code })
    expect(
      await apollo.execute(DeleteInviteDocument, params, as(admin))
    ).to.haveGraphQLErrors({ code: InviteNotFoundError.code })
  })

  it('are not the same as invitations to the server', async () => {
    const email = createRandomEmail()
    const { token } = await captureCreatedInvite(
      async () => await createServerInviteDirectly({ email }, owner.id)
    )
    expect(await find(null, token)).to.be.null
    expect(await use(invitee, token)).to.haveGraphQLErrors({
      code: InviteFinalizedForNewEmail.code
    })

    // Also if it is for the user who wants to use it
    await db(ServerInvites.name)
      .where({ token })
      .update({ target: buildUserTarget(invitee.id) })
    expect(await use(invitee, token)).to.haveGraphQLErrors({
      code: InviteFinalizingError.code,
      message: 'Attempting to finalize non-project invite as project invite'
    })
  })
})
