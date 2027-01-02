import { db } from '@/db/knex'
import type {
  ProjectUpdateInput,
  UserProjectsFilter
} from '@/modules/core/graph/generated/graphql'
import {
  CreateProjectDocument,
  DeleteProjectDocument,
  GetProjectDocument,
  GetProjectTeamDocument,
  GetUserProjectListDocument,
  LeaveProjectDocument,
  ProjectVisibility,
  TokenResourceIdentifierType,
  UpdateProjectDocument,
  UpdateProjectRoleDocument,
  UpdateStreamDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { updateUserServerRoleFactory } from '@/modules/core/repositories/users'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { registerOrUpdateRole } from '@/modules/shared/repositories/roles'
import { WorkspaceAcl, Workspaces } from '@/modules/workspacesCore/helpers/db'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import {
  addToStream,
  createTestStream,
  getUserStreamRole
} from '@/test/speckle-helpers/streamHelper'
import type { StreamRoles, WorkspaceRoles } from '@speckle/shared'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { invert } from 'lodash-es'

describe('Managing projects', () => {
  const admin = buildBasicTestUser({ name: 'admin', role: Roles.Server.Admin })
  const owner = buildBasicTestUser({ name: 'owner' })
  const contributor = buildBasicTestUser({ name: 'contributor' })
  const stranger = buildBasicTestUser({ name: 'stranger' })
  const guest = buildBasicTestUser({ name: 'guest' })
  let apollo: TestApolloServer

  before(async () => {
    // The first user of a server becomes an administrator
    await createTestUser(admin)
    await createTestUsers([owner, contributor, stranger, guest])
    await updateUserServerRoleFactory({ db })({
      userId: guest.id,
      role: Roles.Server.Guest
    })
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  const as = (user: BasicTestUser) => ({ authUserId: user.id })
  /** The rights of a token that is only for some projects */
  const onlyFor = (...projectIds: string[]) => ({
    context: {
      resourceAccessRules: projectIds.map((id) => ({
        id,
        type: TokenResourceIdentifierType.Project
      }))
    }
  })

  const createProject = async (overrides?: Partial<BasicTestStream>) => {
    const project = await createTestStream(
      buildBasicTestProject({ isPublic: false, ...overrides }),
      owner
    )
    await addToStream(project, contributor, Roles.Stream.Contributor)
    return project
  }
  const read = async (id: string) => {
    const res = await apollo.execute(GetProjectDocument, { id })
    return res.data?.project
  }

  describe('by creating one', () => {
    it('gives it a name if there is none', async () => {
      const res = await apollo.execute(
        CreateProjectDocument,
        { input: { visibility: ProjectVisibility.Public } },
        { assertNoErrors: true }
      )
      const project = res.data!.projectMutations.create
      expect(project.name).to.match(/^[A-Z][a-z]+ [A-Z][a-z]+$/)
      expect(project.visibility).to.equal(ProjectVisibility.Public)
      expect(project.role).to.equal(Roles.Stream.Owner)
      expect(await read(project.id)).to.deep.include(project)
    })

    it('is refused with a token for other projects', async () => {
      const res = await apollo.execute(
        CreateProjectDocument,
        { input: {} },
        onlyFor('another')
      )
      expect(res).to.haveGraphQLErrors(
        'You are not authorized to create a new project resource'
      )
    })
  })

  describe('by changing one', () => {
    const update = async (input: ProjectUpdateInput, user = owner) =>
      await apollo.execute(UpdateProjectDocument, { input }, as(user))

    it('changes what is given and leaves the rest', async () => {
      const { id } = await createProject({ name: 'before', description: 'text' })
      const res = await update({
        id,
        name: 'after',
        visibility: ProjectVisibility.Public,
        allowPublicComments: true
      })
      expect(res).to.not.haveGraphQLErrors()
      const expected = {
        name: 'after',
        description: 'text',
        visibility: ProjectVisibility.Public,
        allowPublicComments: true
      }
      expect(res.data!.projectMutations.update).to.deep.include(expected)
      expect(await read(id)).to.deep.include(expected)
    })

    it('leaves what is empty', async () => {
      const before = { name: 'before', description: 'text' }
      const { id } = await createProject({ ...before, isPublic: true })
      const expected = { ...before, visibility: ProjectVisibility.Public }

      const empty = { name: '', description: null }
      expect(
        await update({ id, ...empty, visibility: null })
      ).to.not.haveGraphQLErrors()
      expect(await read(id)).to.deep.include(expected)

      // The same for older clients
      const res = await apollo.execute(UpdateStreamDocument, {
        stream: { id, ...empty, isPublic: null }
      })
      expect(res).to.not.haveGraphQLErrors()
      expect(await read(id)).to.deep.include(expected)
    })

    it('stops the comments of the public in a project that is private', async () => {
      const { id } = await createProject({ isPublic: true })
      await update({ id, allowPublicComments: true })
      expect((await read(id))!.allowPublicComments).to.be.true
      await update({ id, visibility: ProjectVisibility.Private })
      expect((await read(id))!.allowPublicComments).to.be.false
    })

    it('is refused to others than the owner', async () => {
      const { id } = await createProject({ name: 'before' })
      for (const user of [contributor, stranger]) {
        expect(await update({ id, name: 'after' }, user)).to.haveGraphQLErrors({
          code: 'FORBIDDEN'
        })
      }
      expect((await read(id))!.name).to.equal('before')
    })
  })

  describe('by deleting one', () => {
    const remove = async (id: string, options: object) =>
      await apollo.execute(DeleteProjectDocument, { id }, options)

    it('is for the owner', async () => {
      const { id } = await createProject()
      for (const options of [as(contributor), as(stranger), onlyFor('another')]) {
        expect(await remove(id, options)).to.haveGraphQLErrors({ code: 'FORBIDDEN' })
      }
      expect(await read(id)).to.be.ok

      const res = await remove(id, as(owner))
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.projectMutations.delete).to.be.true
      expect(await apollo.execute(GetProjectDocument, { id })).to.haveGraphQLErrors(
        'Project not found'
      )
      expect(await remove(id, as(owner))).to.haveGraphQLErrors('Project not found')
    })

    it('needs a project', async () => {
      expect(await remove('unknown', as(owner))).to.haveGraphQLErrors(
        'Project not found'
      )
    })
  })

  describe('by changing who is in one', () => {
    let project: BasicTestStream

    beforeEach(async () => {
      project = await createProject()
    })

    const changeRole = async (user: BasicTestUser, role: string | null, by = owner) =>
      await apollo.execute(
        UpdateProjectRoleDocument,
        { input: { projectId: project.id, userId: user.id, role } },
        as(by)
      )
    const leave = async (user: BasicTestUser) =>
      await apollo.execute(LeaveProjectDocument, { id: project.id }, as(user))
    const roleOf = async (user: BasicTestUser) =>
      await getUserStreamRole(user.id, project.id)

    it('can give somebody another role', async () => {
      const res = await changeRole(contributor, Roles.Stream.Reviewer)
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.projectMutations.updateRole.id).to.equal(project.id)
      expect(await roleOf(contributor)).to.equal(Roles.Stream.Reviewer)
    })

    it('can take somebody out', async () => {
      expect(await changeRole(contributor, null)).to.not.haveGraphQLErrors()
      expect(await roleOf(contributor)).to.be.null
    })

    it('is refused to others than the owner', async () => {
      const res = await changeRole(owner, null, contributor)
      expect(res).to.haveGraphQLErrors('You are not authorized')
      expect(await roleOf(owner)).to.equal(Roles.Stream.Owner)
    })

    it('can not add somebody, who needs an invitation', async () => {
      const res = await changeRole(stranger, Roles.Stream.Reviewer)
      expect(res).to.haveGraphQLErrors('invite the user to the stream first')
      expect(await roleOf(stranger)).to.be.null
    })

    it('can not give a role that does not exist', async () => {
      const res = await changeRole(contributor, 'stream:king')
      expect(res).to.haveGraphQLErrors('Invalid role specified')
      expect(await roleOf(contributor)).to.equal(Roles.Stream.Contributor)
    })

    it('can not change the own role', async () => {
      const res = await changeRole(owner, Roles.Stream.Reviewer)
      expect(res).to.haveGraphQLErrors(
        'User cannot change their own stream access level'
      )
      expect(await roleOf(owner)).to.equal(Roles.Stream.Owner)
    })

    it('can not make a guest the owner', async () => {
      await addToStream(project, guest, Roles.Stream.Reviewer)
      const res = await changeRole(guest, Roles.Stream.Owner)
      expect(res).to.haveGraphQLErrors('Server guests cannot own streams')
      expect(await roleOf(guest)).to.equal(Roles.Stream.Reviewer)
    })

    it('can not take out the last owner', async () => {
      const res = await changeRole(owner, null)
      expect(res).to.haveGraphQLErrors('A project needs at least one project owner')
      expect(await roleOf(owner)).to.equal(Roles.Stream.Owner)
    })

    it('can be by leaving it', async () => {
      const res = await leave(contributor)
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.projectMutations.leave).to.be.true
      expect(await roleOf(contributor)).to.be.null
    })

    it('can not be by leaving it as the last owner', async () => {
      expect(await leave(owner)).to.haveGraphQLErrors(
        'As the last owner of the project, you cannot leave'
      )
      expect(await roleOf(owner)).to.equal(Roles.Stream.Owner)

      await changeRole(contributor, Roles.Stream.Owner)
      expect(await leave(owner)).to.not.haveGraphQLErrors()
      expect(await roleOf(owner)).to.be.null
    })

    it('can not be by leaving one of others', async () => {
      expect(await leave(stranger)).to.haveGraphQLErrors({ code: 'FORBIDDEN' })
    })
  })

  describe('by listing those of a user', () => {
    const user = buildBasicTestUser({ name: 'somebody' })
    /** The IDs of the projects, the one that changed last at the end */
    const ids = {
      reviewed: '',
      owned: '',
      contributed: '',
      alsoOwned: '',
      inWorkspace: '',
      ofWorkspace: '',
      privateOfWorkspace: ''
    }
    const workspaceId = cryptoRandomString({ length: 10 })

    const setWorkspaceRole = async (role: WorkspaceRoles) => {
      // No module of this server registers the roles of workspaces
      await registerOrUpdateRole({ db })({
        role: {
          name: role,
          description: role,
          weight: 0,
          public: true,
          resourceTarget: 'workspaces',
          aclTableName: 'workspace_acl'
        }
      })
      await db(WorkspaceAcl.name)
        .insert({ workspaceId, userId: user.id, role })
        .onConflict(['workspaceId', 'userId'])
        .merge(['role'])
    }

    after(async () => {
      await db(Workspaces.name).where({ id: workspaceId }).delete()
      await db('user_roles').where({ resourceTarget: 'workspaces' }).delete()
    })

    before(async () => {
      await createTestUser(user)
      await db(Workspaces.name).insert({
        id: workspaceId,
        slug: workspaceId,
        name: 'Workspace',
        createdAt: new Date(),
        updatedAt: new Date()
      })
      await setWorkspaceRole(Roles.Workspace.Member)

      const create = async (
        name: string,
        role?: StreamRoles,
        overrides?: Partial<BasicTestStream>
      ) => {
        const project = await createTestStream(
          buildBasicTestProject({ name, isPublic: false, ...overrides }),
          role === Roles.Stream.Owner ? user : owner
        )
        if (role && role !== Roles.Stream.Owner) await addToStream(project, user, role)
        return project.id
      }
      ids.reviewed = await create('House', Roles.Stream.Reviewer)
      ids.owned = await create('Garden', Roles.Stream.Owner, {
        description: 'Around the house'
      })
      ids.contributed = await create('Bridge', Roles.Stream.Contributor)
      ids.alsoOwned = await create('Tower', Roles.Stream.Owner)
      ids.inWorkspace = await create('Annex', Roles.Stream.Contributor, { workspaceId })
      ids.ofWorkspace = await create('Shed', undefined, { workspaceId, isPublic: true })
      ids.privateOfWorkspace = await create('Cellar', undefined, { workspaceId })
      await create('House of others')
    })

    const list = async (
      variables: {
        limit?: number
        cursor?: string | null
        filter?: UserProjectsFilter
        sortBy?: string[]
      } = {},
      options: object = {}
    ) => {
      const res = await apollo.execute(GetUserProjectListDocument, variables, {
        ...as(user),
        ...options,
        assertNoErrors: true
      })
      const { items, ...rest } = res.data!.activeUser!.projects
      return { ...rest, names: items.map(({ id }) => invert(ids)[id]) }
    }

    const filters: {
      what: string
      variables: () => Parameters<typeof list>[0]
      names: string[]
    }[] = [
      {
        what: 'has those first that changed last',
        variables: () => ({}),
        names: ['inWorkspace', 'alsoOwned', 'contributed', 'owned', 'reviewed']
      },
      {
        what: 'can be ordered by role',
        variables: () => ({ sortBy: ['role'] }),
        names: ['alsoOwned', 'owned', 'inWorkspace', 'contributed', 'reviewed']
      },
      {
        what: 'can be ordered by name',
        variables: () => ({ sortBy: ['name'] }),
        names: ['inWorkspace', 'contributed', 'owned', 'reviewed', 'alsoOwned']
      },
      {
        what: 'can be searched by name and description',
        variables: () => ({ filter: { search: 'hOUSe' } }),
        names: ['owned', 'reviewed']
      },
      {
        what: 'can be searched by ID',
        variables: () => ({ filter: { search: ids.contributed } }),
        names: ['contributed']
      },
      {
        what: 'can be for some roles',
        variables: () => ({
          filter: { onlyWithRoles: [Roles.Stream.Contributor, Roles.Stream.Reviewer] }
        }),
        names: ['inWorkspace', 'contributed', 'reviewed']
      },
      {
        what: 'can be for those outside of workspaces',
        variables: () => ({ filter: { personalOnly: true } }),
        names: ['alsoOwned', 'contributed', 'owned', 'reviewed']
      },
      {
        what: 'can be for a workspace',
        variables: () => ({ filter: { workspaceId } }),
        names: ['inWorkspace']
      },
      {
        what: 'can include what a workspace gives access to',
        variables: () => ({ filter: { includeImplicitAccess: true } }),
        names: [
          'ofWorkspace',
          'inWorkspace',
          'alsoOwned',
          'contributed',
          'owned',
          'reviewed'
        ]
      }
    ]
    filters.forEach(({ what, variables, names }) => {
      it(what, async () => {
        const res = await list(variables())
        expect(res.names).to.deep.equal(names)
        expect(res.totalCount).to.equal(names.length)
        expect(res.numberOfHidden).to.equal(0)
      })
    })

    it('depends on the role in the workspace what that gives access to', async () => {
      const ofWorkspace = async () => {
        const filter = { workspaceId, includeImplicitAccess: true }
        return (await list({ filter })).names
      }
      await setWorkspaceRole(Roles.Workspace.Guest)
      expect(await ofWorkspace()).to.deep.equal(['inWorkspace'])
      await setWorkspaceRole(Roles.Workspace.Admin)
      expect(await ofWorkspace()).to.deep.equal([
        'privateOfWorkspace',
        'ofWorkspace',
        'inWorkspace'
      ])
    })

    it('comes in pages', async () => {
      const first = await list({ limit: 3 })
      expect(first.names).to.deep.equal(['inWorkspace', 'alsoOwned', 'contributed'])
      const second = await list({ limit: 3, cursor: first.cursor })
      expect(second.names).to.deep.equal(['owned', 'reviewed'])
      const third = await list({ limit: 3, cursor: second.cursor })
      expect(third).to.deep.equal({
        names: [],
        totalCount: 5,
        numberOfHidden: 0,
        cursor: null
      })
    })

    it('can be only counted', async () => {
      expect(await list({ limit: 0 })).to.deep.equal({
        names: [],
        totalCount: 5,
        numberOfHidden: 0,
        cursor: null
      })
    })

    it('has only those that a token is for', async () => {
      const res = await list({}, onlyFor(ids.owned))
      expect(res.names).to.deep.equal(['owned'])
      expect(res.totalCount).to.equal(1)
    })
  })

  describe('by reading one', () => {
    it('tells who is in it and which apps it is from', async () => {
      const project = await createProject({ isPublic: true })
      const readTeam = async (user?: BasicTestUser) => {
        const res = await apollo.execute(
          GetProjectTeamDocument,
          { projectId: project.id },
          { authUserId: user?.id ?? null, assertNoErrors: !!user }
        )
        return res.data!.project
      }
      expect((await readTeam(owner)).sourceApps).to.deep.equal([])

      const model = await createTestBranch({
        branch: buildBasicTestModel(),
        stream: project,
        owner
      })
      for (const sourceApplication of ['Revit', 'Rhino', 'Revit']) {
        await createTestCommit({
          id: '',
          objectId: '',
          streamId: project.id,
          authorId: owner.id,
          branchId: model.id,
          sourceApplication
        })
      }
      const res = await readTeam(contributor)
      expect(res.role).to.equal(Roles.Stream.Contributor)
      expect(res.sourceApps).to.have.members(['Revit', 'Rhino'])
      expect(res.team).to.have.deep.members([
        { id: owner.id, role: Roles.Stream.Owner, user: { name: owner.name } },
        {
          id: contributor.id,
          role: Roles.Stream.Contributor,
          user: { name: contributor.name }
        }
      ])
      expect((await readTeam(stranger)).role).to.be.null
    })
  })
})
