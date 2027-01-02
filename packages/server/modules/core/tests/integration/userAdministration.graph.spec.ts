import type { SearchLimitedUsersQueryVariables } from '@/modules/core/graph/generated/graphql'
import {
  ChangeUserRoleDocument,
  CreateServerInviteDocument,
  DeleteOwnUserDocument,
  DeleteUserAsAdminDocument,
  FinishOnboardingDocument,
  GetAdminInviteListDocument,
  GetAdminUserListDocument,
  GetOnboardingStateDocument,
  GetPasswordStrengthDocument,
  GetProjectDocument,
  GetServerRolesAndScopesDocument,
  GetServerStatisticsDocument,
  GetUserByIdDocument,
  GetUsersByEmailDocument,
  SearchLimitedUsersDocument,
  ServerRole,
  UpdateEmailVerificationDocument
} from '@/modules/core/graph/generated/graphql'
import { AllScopes, Roles, Scopes } from '@/modules/core/helpers/mainConstants'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import {
  enableNewFrontendMessaging,
  speckleAutomateUrl
} from '@/modules/shared/helpers/envHelper'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import {
  addToStream,
  createTestStream,
  getUserStreamRole
} from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { without } from 'lodash-es'

describe('Administering users', () => {
  const admin = buildBasicTestUser({ name: 'admin', role: Roles.Server.Admin })
  const user = buildBasicTestUser({ name: 'user' })
  let apollo: TestApolloServer

  before(async () => {
    await beforeEachContext()
    // The first user of a server becomes an administrator
    await createTestUser(admin)
    await createTestUser(user)
    apollo = await testApolloServer({ authUserId: admin.id })
  })

  const as = ({ id }: BasicTestUser) => ({
    authUserId: id,
    context: { role: id === admin.id ? Roles.Server.Admin : Roles.Server.User }
  })
  const read = async ({ id }: BasicTestUser) => {
    const res = await apollo.execute(GetUserByIdDocument, { id })
    return res.data?.user
  }

  describe('by their role', () => {
    const changeRole = async ({ id }: BasicTestUser, role: string, by = admin) =>
      await apollo.execute(ChangeUserRoleDocument, { input: { id, role } }, as(by))

    it('gives and takes the role of an administrator', async () => {
      for (const role of [Roles.Server.Admin, Roles.Server.User]) {
        const res = await changeRole(user, role)
        expect(res).to.not.haveGraphQLErrors()
        expect(res.data!.userRoleChange).to.be.true
        expect((await read(user))!.role).to.equal(role)
      }
    })

    it('needs one administrator', async () => {
      expect(await changeRole(admin, Roles.Server.User)).to.haveGraphQLErrors(
        'Cannot remove the last admin role from the server'
      )
      expect((await read(admin))!.role).to.equal(Roles.Server.Admin)
    })

    it('needs a role that exists and is turned on', async () => {
      expect(await changeRole(user, 'server:king')).to.haveGraphQLErrors(
        'Invalid role specified'
      )
      expect(await changeRole(user, Roles.Server.Guest)).to.haveGraphQLErrors(
        'Guest role is not enabled'
      )
      expect((await read(user))!.role).to.equal(Roles.Server.User)
    })

    it('is refused to others', async () => {
      const res = await changeRole(user, Roles.Server.Admin, user)
      expect(res).to.haveGraphQLErrors('You do not have the required server role')
      expect((await read(user))!.role).to.equal(Roles.Server.User)
    })
  })

  describe('by deleting them', () => {
    it('deletes the projects that are only theirs', async () => {
      for (const byAdmin of [true, false]) {
        const leaver = buildBasicTestUser()
        await createTestUser(leaver)
        const own = await createTestStream(buildBasicTestProject(), leaver)
        const shared = await createTestStream(buildBasicTestProject(), leaver)
        await addToStream(shared, user, Roles.Stream.Owner)
        const ofUser = await createTestStream(buildBasicTestProject(), user)
        await addToStream(ofUser, leaver, Roles.Stream.Contributor)

        // Capital letters make no difference
        const variables = { email: leaver.email.toUpperCase() }
        if (byAdmin) {
          const res = await apollo.execute(DeleteUserAsAdminDocument, variables)
          expect(res).to.not.haveGraphQLErrors()
          expect(res.data!.adminDeleteUser).to.be.true
        } else {
          const res = await apollo.execute(DeleteOwnUserDocument, variables, as(leaver))
          expect(res).to.not.haveGraphQLErrors()
          expect(res.data!.userDelete).to.be.true
        }

        expect(await read(leaver)).to.be.null
        const readProject = async (id: string) =>
          await apollo.execute(GetProjectDocument, { id })
        expect(await readProject(own.id)).to.haveGraphQLErrors('Project not found')
        for (const { id } of [shared, ofUser]) {
          expect(await readProject(id)).to.not.haveGraphQLErrors()
          expect(await getUserStreamRole(leaver.id, id)).to.be.null
          expect(await getUserStreamRole(user.id, id)).to.equal(Roles.Stream.Owner)
        }
      }
    })

    it('needs the right address', async () => {
      const email = 'nobody@example.org'
      const own = await apollo.execute(DeleteOwnUserDocument, { email }, as(user))
      expect(own).to.haveGraphQLErrors('emails do not match')
      const byAdmin = await apollo.execute(DeleteUserAsAdminDocument, { email })
      expect(byAdmin).to.not.haveGraphQLErrors()
      expect(byAdmin.data!.adminDeleteUser).to.be.false
      expect(await read(user)).to.be.ok
    })

    it('leaves one administrator', async () => {
      const { email } = admin
      const results = [
        await apollo.execute(DeleteOwnUserDocument, { email }),
        await apollo.execute(DeleteUserAsAdminDocument, { email })
      ]
      for (const res of results) {
        expect(res).to.haveGraphQLErrors(
          'Cannot remove the last admin role from the server'
        )
      }
      expect(await read(admin)).to.be.ok
    })

    it('is refused to others', async () => {
      const { email } = admin
      const res = await apollo.execute(DeleteUserAsAdminDocument, { email }, as(user))
      expect(res).to.haveGraphQLErrors('You do not have the required server role')
    })
  })

  describe('by their address', () => {
    const readEmail = async (
      who: BasicTestUser,
      by: BasicTestUser,
      scopes: string[] = AllScopes
    ) => {
      const { role } = as(by).context
      const res = await apollo.execute(
        GetUserByIdDocument,
        { id: who.id },
        { authUserId: by.id, context: { role, scopes }, assertNoErrors: true }
      )
      return res.data!.user!.email
    }

    it('shows it to the user and to administrators', async () => {
      expect(await readEmail(user, user)).to.equal(user.email.toLowerCase())
      expect(await readEmail(user, admin)).to.equal(user.email.toLowerCase())
      expect(await readEmail(admin, user)).to.be.null
    })

    it('needs the right scope', async () => {
      const withoutOwn = without(AllScopes, Scopes.Profile.Email)
      const withoutOthers = without(AllScopes, Scopes.Users.Email)
      expect(await readEmail(user, user, withoutOwn)).to.be.null
      expect(await readEmail(user, admin, withoutOthers)).to.be.null
    })

    it('marks it as verified or not', async () => {
      const update = async (email: string, verified?: boolean) =>
        await apollo.execute(UpdateEmailVerificationDocument, {
          input: { email, verified }
        })
      for (const verified of [undefined, false, true]) {
        const res = await update(` ${user.email.toUpperCase()} `, verified)
        expect(res).to.not.haveGraphQLErrors()
        // The answer is whether the address is verified now
        expect(res.data!.admin.updateEmailVerification).to.equal(verified ?? true)
        expect((await read(user))!.verified).to.equal(verified ?? true)
      }
      const res = await update('nobody@example.org')
      expect(res.data!.admin.updateEmailVerification).to.be.false
    })
  })

  describe('by looking for them', () => {
    const people = {
      ada: buildBasicTestUser({ name: 'Ada of the list' }),
      grace: buildBasicTestUser({ name: 'Grace of the list' }),
      archived: buildBasicTestUser({ name: 'Alan of the list' })
    }
    const nameOf = (id: string) =>
      Object.entries(people).find(([, person]) => person.id === id)?.[0]

    before(async () => {
      for (const person of Object.values(people)) await createTestUser(person)
      await apollo.execute(
        ChangeUserRoleDocument,
        { input: { id: people.archived.id, role: Roles.Server.ArchivedUser } },
        { assertNoErrors: true }
      )
    })

    it('lists them for an administrator, from new to old, in pages', async () => {
      const list = async (
        variables: { cursor?: string | null; role?: ServerRole } = {}
      ) => {
        const { data } = await apollo.execute(
          GetAdminUserListDocument,
          { query: 'of the LIST', limit: 2, ...variables },
          { assertNoErrors: true }
        )
        const { items, ...rest } = data!.admin.userList
        return { ...rest, names: items.map(({ id }) => nameOf(id)) }
      }
      const first = await list()
      expect(first.names).to.deep.equal(['archived', 'grace'])
      const second = await list({ cursor: first.cursor })
      expect(second.names).to.deep.equal(['ada'])
      const third = await list({ cursor: second.cursor })
      expect(third).to.deep.equal({ names: [], totalCount: 3, cursor: null })

      const users = await list({ role: ServerRole.ServerUser })
      expect(users.names).to.deep.equal(['grace', 'ada'])
      expect(users.totalCount).to.equal(2)

      const res = await apollo.execute(GetAdminUserListDocument, { cursor: 'text' })
      expect(res).to.haveGraphQLErrors('Invalid cursor provided')
    })

    describe('as any user', () => {
      const search = async (variables: SearchLimitedUsersQueryVariables) => {
        const res = await apollo.execute(SearchLimitedUsersDocument, variables, {
          ...as(user),
          assertNoErrors: true
        })
        const { items, cursor } = res.data!.userSearch
        return { cursor, names: items.map(({ id }) => nameOf(id)) }
      }

      it('finds them by a part of the name', async () => {
        expect((await search({ query: 'of the list' })).names).to.deep.equal([
          'grace',
          'ada'
        ])
        const all = await search({ query: 'of the list', archived: true })
        expect(all.names).to.deep.equal(['archived', 'grace', 'ada'])
        const byEmail = await search({ query: 'of the list', emailOnly: true })
        expect(byEmail.names).to.deep.equal([])
      })

      it('finds them by the whole address', async () => {
        for (const emailOnly of [true, false]) {
          const query = people.ada.email.toUpperCase()
          expect((await search({ query, emailOnly })).names).to.deep.equal(['ada'])
        }
      })

      it('finds those that are archived only if asked to', async () => {
        const query = people.archived.email
        for (const emailOnly of [true, false]) {
          const res = await search({ query, emailOnly })
          expect(res.names, `${emailOnly}`).to.deep.equal([])
          const all = await search({ query, emailOnly, archived: true })
          expect(all.names).to.deep.equal(['archived'])
        }
      })

      it('comes in pages', async () => {
        const first = await search({ query: 'of the list', limit: 1 })
        expect(first.names).to.deep.equal(['grace'])
        const second = await search({
          query: 'of the list',
          limit: 1,
          cursor: first.cursor
        })
        expect(second.names).to.deep.equal(['ada'])
      })

      it('needs a question that is not too short or too large', async () => {
        const ask = async (variables: { query: string; limit?: number }) =>
          await apollo.execute(SearchLimitedUsersDocument, variables)
        expect(await ask({ query: 'ab' })).to.haveGraphQLErrors(
          'Search query must be at least 3 characters'
        )
        expect(await ask({ query: 'abc', limit: 101 })).to.haveGraphQLErrors(
          'Cannot return more than 100 items'
        )
      })

      it('finds several by their addresses, in the same order', async () => {
        const ask = async (emails: string[], limit?: number) =>
          await apollo.execute(GetUsersByEmailDocument, { input: { emails, limit } })
        const res = await ask([
          people.grace.email.toUpperCase(),
          'nobody@example.org',
          people.ada.email
        ])
        expect(res).to.not.haveGraphQLErrors()
        expect(
          res.data!.usersByEmail.map((found) => found && nameOf(found.id))
        ).to.deep.equal(['grace', null, 'ada'])

        expect(await ask([])).to.haveGraphQLErrors('Must provide at least one email')
        expect(await ask([people.ada.email], 21)).to.haveGraphQLErrors(
          'Cannot return more than 20 items'
        )
      })
    })
  })

  it('lists the invitations to the server, in pages', async () => {
    const emails = ['one', 'two', 'three'].map((name) => `${name}@guests.example.org`)
    for (const email of emails) {
      await apollo.execute(
        CreateServerInviteDocument,
        { input: { email } },
        { assertNoErrors: true }
      )
    }
    const list = async (cursor?: string | null) => {
      const { data } = await apollo.execute(
        GetAdminInviteListDocument,
        { query: 'guests.example', limit: 2, cursor },
        { assertNoErrors: true }
      )
      return data!.admin.inviteList
    }
    const toItem = (email: string) => ({ email, invitedBy: { id: admin.id } })
    const first = await list()
    expect(first.totalCount).to.equal(3)
    expect(first.items).to.deep.equal([emails[2], emails[1]].map(toItem))
    const second = await list(first.cursor)
    expect(second.items).to.deep.equal([toItem(emails[0])])
    expect(await list(second.cursor)).to.deep.equal({
      items: [],
      totalCount: 3,
      cursor: null
    })
  })

  it('counts what is on the server', async () => {
    const count = async () => {
      const { data } = await apollo.execute(
        GetServerStatisticsDocument,
        {},
        { assertNoErrors: true }
      )
      return data!.admin.serverStatistics
    }
    const before = await count()
    await createTestUsers([buildBasicTestUser(), buildBasicTestUser()])
    await createTestStream(buildBasicTestProject(), user)
    const after = await count()
    expect(after.totalUserCount).to.equal(before.totalUserCount + 2)
    expect(after.totalProjectCount).to.equal(before.totalProjectCount + 1)
  })

  it('tells which roles and scopes there are', async () => {
    const { data } = await apollo.execute(
      GetServerRolesAndScopesDocument,
      {},
      { assertNoErrors: true }
    )
    const { roles, scopes, serverRoles, ...rest } = data!.serverInfo
    expect(roles.map(({ name }) => name)).to.include.members(
      Object.values(Roles.Stream)
    )
    expect(scopes.map(({ name }) => name)).to.include.members([
      Scopes.Streams.Read,
      Scopes.Profile.Read
    ])
    // Guests are not turned on
    expect(serverRoles.map(({ id }) => id)).to.have.members(
      without(Object.values(Roles.Server), Roles.Server.Guest)
    )
    for (const { title } of serverRoles) expect(title).to.be.ok
    expect(rest).to.deep.equal({
      automateUrl: speckleAutomateUrl() ?? null,
      enableNewWebUiMessaging: enableNewFrontendMessaging()
    })
  })

  it('tells how strong a password is', async () => {
    const score = async (password: string) => {
      const { data } = await apollo.execute(
        GetPasswordStrengthDocument,
        { password },
        { assertNoErrors: true }
      )
      return data!.userPwdStrength
    }
    const weak = await score('password')
    expect(weak.score).to.equal(0)
    expect(weak.feedback.warning).to.be.ok
    expect((await score('correct horse battery staple of mine')).score).to.equal(4)
  })

  it('remembers who has finished the introduction', async () => {
    const finish = async (input?: { role: string; plans: string[]; source: string }) =>
      await apollo.execute(FinishOnboardingDocument, { input }, as(newcomer))
    const isFinished = async () => {
      const res = await apollo.execute(GetOnboardingStateDocument, {}, as(newcomer))
      return res.data!.activeUser!.isOnboardingFinished
    }
    const newcomer = buildBasicTestUser()
    await createTestUser(newcomer)
    expect(await isFinished()).to.be.false
    for (const input of [undefined, { role: 'a', plans: ['b'], source: 'c' }]) {
      const res = await finish(input)
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.activeUserMutations.finishOnboarding).to.be.true
      expect(await isFinished()).to.be.true
    }
  })
})
