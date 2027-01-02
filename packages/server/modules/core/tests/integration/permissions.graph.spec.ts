import { db } from '@/db/knex'
import {
  GetProjectPermissionsDocument,
  GetUserPermissionsDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { updateUserServerRoleFactory } from '@/modules/core/repositories/users'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { isObjectLike } from 'lodash-es'

type Permission = {
  authorized: boolean
  code: string
  errorMessage?: string | null
}

/** The names of the permissions that somebody has. Those that are refused have a reason */
const allowed = (permissions: Record<string, unknown>) =>
  Object.entries(permissions)
    .filter((entry): entry is [string, Permission] => isObjectLike(entry[1]))
    .filter(([name, { authorized, code, errorMessage }]) => {
      if (authorized) {
        expect({ code, errorMessage }, name).to.deep.equal({
          code: 'OK',
          errorMessage: null
        })
      } else {
        expect(code, name).to.be.ok.and.not.equal('OK')
        expect(errorMessage, name).to.be.ok
      }
      return authorized
    })
    .map(([name]) => name)

describe('Permissions', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  const contributor = buildBasicTestUser({ name: 'contributor' })
  const reviewer = buildBasicTestUser({ name: 'reviewer' })
  const stranger = buildBasicTestUser({ name: 'stranger' })
  const guest = buildBasicTestUser({ name: 'guest' })
  const admin = buildBasicTestUser({ name: 'admin', role: Roles.Server.Admin })
  let apollo: TestApolloServer
  let project: BasicTestStream
  let model: BasicTestBranch
  let version: BasicTestCommit

  before(async () => {
    // The first user of a server becomes an administrator
    await createTestUser(admin)
    await createTestUsers([owner, contributor, reviewer, stranger, guest])
    await updateUserServerRoleFactory({ db })({
      userId: guest.id,
      role: Roles.Server.Guest
    })
    apollo = await testApolloServer()
    project = await createTestStream(buildBasicTestProject({ isPublic: true }), owner)
    await addToStream(project, contributor, Roles.Stream.Contributor)
    await addToStream(project, reviewer, Roles.Stream.Reviewer)
    model = await createTestBranch({
      branch: buildBasicTestModel(),
      stream: project,
      owner
    })
    version = await createTestCommit({
      id: '',
      objectId: '',
      streamId: project.id,
      authorId: owner.id,
      branchId: model.id
    })
  })

  const everybody = {
    project: ['canRead'],
    model: [],
    version: []
  }
  const people: {
    who: string
    user?: BasicTestUser
    project: string[]
    model: string[]
    version: string[]
  }[] = [
    {
      who: 'the owner of a project',
      user: owner,
      project: [
        'canCreateModel',
        'canRead',
        'canUpdate',
        'canDelete',
        'canUpdateAllowPublicComments',
        'canReadSettings',
        'canReadWebhooks',
        'canRequestRender',
        'canPublish',
        'canLoad',
        'canInvite',
        'canReadEmbedTokens',
        'canCreateEmbedTokens',
        'canRevokeEmbedTokens'
      ],
      model: ['canUpdate', 'canDelete', 'canCreateVersion'],
      version: ['canUpdate', 'canReceive']
    },
    {
      who: 'a contributor',
      user: contributor,
      project: [
        'canCreateModel',
        'canRead',
        'canReadSettings',
        'canLeave',
        'canRequestRender',
        'canPublish',
        'canLoad'
      ],
      model: ['canUpdate', 'canCreateVersion'],
      version: ['canReceive']
    },
    {
      who: 'a reviewer',
      user: reviewer,
      project: ['canRead', 'canReadSettings', 'canLeave', 'canRequestRender'],
      model: [],
      version: []
    },
    { who: 'a user who is not in the project', user: stranger, ...everybody },
    {
      who: 'an administrator who is not in the project',
      user: admin,
      ...everybody,
      project: ['canRead', 'canDelete']
    },
    { who: 'a visitor', user: undefined, ...everybody }
  ]
  people.forEach(({ who, user, ...expected }) => {
    it(`in a public project, of ${who}`, async () => {
      const { data } = await apollo.execute(
        GetProjectPermissionsDocument,
        { projectId: project.id, modelId: model.id, versionId: version.id },
        { authUserId: user?.id ?? null, assertNoErrors: true }
      )
      expect({
        project: allowed(data!.project.permissions),
        model: allowed(data!.project.model.permissions),
        version: allowed(data!.project.version.permissions)
      }).to.deep.equal(expected)
    })
  })

  const users = [
    { who: 'a user', user: stranger, expected: ['canCreatePersonalProject'] },
    { who: 'a guest', user: guest, expected: [] }
  ]
  users.forEach(({ who, user, expected }) => {
    it(`on a server, of ${who}`, async () => {
      const { data } = await apollo.execute(
        GetUserPermissionsDocument,
        {},
        { authUserId: user.id, assertNoErrors: true }
      )
      expect(allowed(data!.activeUser!.permissions)).to.deep.equal(expected)
    })
  })
})
