import type {
  GetModelVersionsQueryVariables,
  GetProjectModelsTreeQueryVariables,
  ProjectModelsFilter
} from '@/modules/core/graph/generated/graphql'
import {
  CreateNamedModelDocument,
  DeleteProjectModelDocument,
  DeleteProjectVersionsDocument,
  GetActiveUserVersionCountDocument,
  GetModelByNameDocument,
  GetModelVersionDocument,
  GetModelVersionsDocument,
  GetProjectModelDocument,
  GetProjectModelsDocument,
  GetProjectModelsTreeDocument,
  GetPaginatedProjectVersionsDocument,
  MoveProjectVersionsDocument,
  UpdateProjectModelDocument,
  UpdateProjectVersionDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { insertBranchesFactory } from '@/modules/core/repositories/branches'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { getProjectDbClient } from '@/modules/multiregion/utils/dbSelector'
import { getServerOrigin } from '@/modules/shared/helpers/envHelper'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { ExecuteOperationResponse, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'

describe('Models and versions of a project', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  const contributor = buildBasicTestUser({ name: 'contributor' })
  const stranger = buildBasicTestUser({ name: 'stranger' })
  let apollo: TestApolloServer

  before(async () => {
    await createTestUsers([owner, contributor, stranger])
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  const createProject = async () => {
    const project = await createTestStream(
      buildBasicTestProject({ isPublic: false }),
      owner
    )
    await addToStream(project, contributor, Roles.Stream.Contributor)
    return project
  }
  const createModel = async (project: BasicTestStream, name: string) =>
    await createTestBranch({
      branch: buildBasicTestModel({ name }),
      stream: project,
      owner
    })
  const createVersion = async (
    model: BasicTestBranch,
    author: BasicTestUser = owner,
    sourceApplication?: string
  ) => {
    const version = await createTestCommit({
      id: '',
      objectId: '',
      streamId: model.streamId,
      authorId: author.id,
      branchId: model.id,
      sourceApplication
    })
    return version.id
  }

  describe('when read', () => {
    let project: BasicTestStream
    let house: BasicTestBranch
    let roof: BasicTestBranch
    let garden: BasicTestBranch
    /** From old to new */
    let houseVersions: string[]
    let roofVersion: string

    before(async () => {
      project = await createProject()
      garden = await createModel(project, 'garden')
      house = await createModel(project, 'house')
      roof = await createModel(project, 'house/roof')
      houseVersions = [
        await createVersion(house),
        await createVersion(house, contributor),
        await createVersion(house)
      ]
      roofVersion = await createVersion(roof, contributor, 'Rhino7')
    })

    describe('as a list of models', () => {
      const modelsWith = async (
        filter?: ProjectModelsFilter,
        page?: { limit?: number; cursor?: string | null }
      ) => {
        const res = await apollo.execute(
          GetProjectModelsDocument,
          { projectId: project.id, filter, ...page },
          { assertNoErrors: true }
        )
        const { items, totalCount, cursor } = res.data!.project.models
        return { names: items.map((item) => item.name), totalCount, cursor }
      }

      const filters: {
        what: string
        filter: () => ProjectModelsFilter
        names: string[]
      }[] = [
        {
          what: 'nothing, without the empty model that every project gets',
          filter: () => ({}),
          names: ['house/roof', 'house', 'garden']
        },
        {
          what: 'a part of the name',
          filter: () => ({ search: 'OUS' }),
          names: ['house/roof', 'house']
        },
        {
          what: 'the author of a version',
          filter: () => ({ contributors: [contributor.id] }),
          names: ['house/roof', 'house']
        },
        {
          what: 'an application, whatever its version',
          filter: () => ({ sourceApps: ['rhino', 'revit'] }),
          names: ['house/roof']
        },
        {
          what: 'having versions',
          filter: () => ({ onlyWithVersions: true }),
          names: ['house/roof', 'house']
        },
        {
          what: 'IDs',
          filter: () => ({ ids: [garden.id, house.id] }),
          names: ['house', 'garden']
        },
        { what: 'an empty list of IDs', filter: () => ({ ids: [] }), names: [] },
        {
          what: 'IDs to leave out',
          filter: () => ({ excludeIds: [house.id] }),
          names: ['house/roof', 'garden']
        }
      ]
      filters.forEach(({ what, filter, names }) => {
        it(`can be filtered by ${what}`, async () => {
          const models = await modelsWith(filter())
          expect(models.names).to.deep.equal(names)
          expect(models.totalCount).to.equal(names.length)
        })
      })

      it('comes in pages', async () => {
        const first = await modelsWith({}, { limit: 2 })
        expect(first.names).to.deep.equal(['house/roof', 'house'])
        expect(first.totalCount).to.equal(3)

        const second = await modelsWith({}, { limit: 2, cursor: first.cursor })
        expect(second.names).to.deep.equal(['garden'])
        expect(second.totalCount).to.equal(3)

        const third = await modelsWith({}, { limit: 2, cursor: second.cursor })
        expect(third).to.deep.equal({ names: [], totalCount: 3, cursor: null })
      })

      it('can be only counted, without the empty model that every project gets', async () => {
        const expected = { names: [], totalCount: 3, cursor: null }
        expect(await modelsWith(undefined, { limit: 0 })).to.deep.equal(expected)
        expect(await modelsWith({ search: 'ous' }, { limit: 0 })).to.deep.equal({
          ...expected,
          totalCount: 2
        })
      })
    })

    describe('as a tree of models', () => {
      const treeWith = async (
        variables: Omit<GetProjectModelsTreeQueryVariables, 'projectId'>
      ) => {
        const res = await apollo.execute(
          GetProjectModelsTreeDocument,
          { projectId: project.id, ...variables },
          { assertNoErrors: true }
        )
        return res.data!.project.modelsTree
      }

      it('has models inside of others', async () => {
        const { items } = await treeWith({})
        expect(
          items.map(({ name, model, hasChildren }) => ({ name, model, hasChildren }))
        ).to.deep.equal([
          {
            name: 'house',
            model: { id: house.id, name: 'house' },
            hasChildren: true
          },
          {
            name: 'garden',
            model: { id: garden.id, name: 'garden' },
            hasChildren: false
          }
        ])
      })

      it('comes in pages', async () => {
        const first = await treeWith({ limit: 1 })
        expect(first.items.map((item) => item.name)).to.deep.equal(['house'])
        expect(first.totalCount).to.equal(2)
        const second = await treeWith({ limit: 1, cursor: first.cursor })
        expect(second.items.map((item) => item.name)).to.deep.equal(['garden'])
      })

      const filters = [
        {
          what: 'a part of the name',
          filter: () => ({ search: 'OUS' }),
          items: [
            ['roof', 'house/roof', false],
            ['house', 'house', true]
          ]
        },
        {
          what: 'the author of a version',
          filter: () => ({ contributors: [owner.id] }),
          items: [['house', 'house', true]]
        },
        {
          what: 'an application',
          filter: () => ({ sourceApps: ['rhino'] }),
          items: [['roof', 'house/roof', false]]
        }
      ]
      filters.forEach(({ what, filter, items }) => {
        it(`is flat when filtered by ${what}`, async () => {
          const tree = await treeWith({ filter: filter() })
          expect(tree.totalCount).to.equal(items.length)
          expect(
            tree.items.map((item) => [item.name, item.fullName, item.hasChildren])
          ).to.deep.equal(items)
        })
      })

      it('comes in pages when filtered', async () => {
        const filter = { search: 'ous' }
        const first = await treeWith({ filter, limit: 1 })
        expect(first.items.map((item) => item.name)).to.deep.equal(['roof'])
        const second = await treeWith({ filter, limit: 1, cursor: first.cursor })
        expect(second.items.map((item) => item.name)).to.deep.equal(['house'])
      })
    })

    describe('as one model', () => {
      const getModel = async (modelId: string) =>
        await apollo.execute(GetProjectModelDocument, {
          projectId: project.id,
          modelId
        })

      it('has its names, its author, its children and its picture', async () => {
        const res = await getModel(house.id)
        expect(res).to.not.haveGraphQLErrors()
        expect(res.data!.project.model).to.deep.equal({
          id: house.id,
          name: 'house',
          displayName: 'house',
          projectId: project.id,
          author: { id: owner.id },
          childrenTree: [{ fullName: 'house/roof' }],
          previewUrl: `${getServerOrigin()}/preview/${project.id}/commits/${
            houseVersions[2]
          }`
        })
        const child = await getModel(roof.id)
        expect(child.data!.project.model.displayName).to.equal('roof')
      })

      it('has no picture without versions', async () => {
        const res = await getModel(garden.id)
        expect(res).to.not.haveGraphQLErrors()
        expect(res.data!.project.model.previewUrl).to.be.null
      })

      it('must exist', async () => {
        expect(await getModel('unknown')).to.haveGraphQLErrors('Model not found')
      })
    })

    describe('as versions', () => {
      const versionsOf = async (
        variables?: Omit<GetModelVersionsQueryVariables, 'projectId' | 'modelId'>
      ) => {
        const res = await apollo.execute(
          GetModelVersionsDocument,
          { projectId: project.id, modelId: house.id, ...variables },
          { assertNoErrors: true }
        )
        const { items, totalCount, cursor } = res.data!.project.model.versions
        return { ids: items.map((item) => item.id), totalCount, cursor }
      }

      it('come from new to old, in pages', async () => {
        const [oldest, middle, newest] = houseVersions
        const first = await versionsOf({ limit: 2 })
        expect(first.ids).to.deep.equal([newest, middle])
        expect(first.totalCount).to.equal(3)
        const second = await versionsOf({ limit: 2, cursor: first.cursor })
        expect(second.ids).to.deep.equal([oldest])
      })

      it('can start with chosen ones', async () => {
        const [oldest, middle, newest] = houseVersions
        const filter = { priorityIds: [oldest] }
        expect((await versionsOf({ filter })).ids).to.deep.equal([
          oldest,
          newest,
          middle
        ])
        const only = await versionsOf({ filter: { ...filter, priorityIdsOnly: true } })
        expect(only.ids).to.deep.equal([oldest])
        expect(only.totalCount).to.equal(1)
      })

      it('can be only counted', async () => {
        const expected = { ids: [], totalCount: 3, cursor: null }
        expect(await versionsOf({ limit: 0 })).to.deep.equal(expected)
      })

      it('can be read for the whole project', async () => {
        const inProject = async (page?: { limit: number; cursor?: string | null }) => {
          const res = await apollo.execute(
            GetPaginatedProjectVersionsDocument,
            { projectId: project.id, ...page },
            { assertNoErrors: true }
          )
          const { items, totalCount, cursor } = res.data!.project.versions
          return { ids: items.map((item) => item.id), totalCount, cursor }
        }
        const all = [...houseVersions, roofVersion].reverse()
        const { ids, totalCount } = await inProject()
        expect(ids).to.deep.equal(all)
        expect(totalCount).to.equal(4)

        const first = await inProject({ limit: 3 })
        expect(first.ids).to.deep.equal(all.slice(0, 3))
        const second = await inProject({ limit: 3, cursor: first.cursor })
        expect(second.ids).to.deep.equal(all.slice(3))
        expect(await inProject({ limit: 0 })).to.deep.equal({
          ids: [],
          totalCount: 4,
          cursor: null
        })
      })

      it('can be read one at a time, from their own model', async () => {
        const getVersion = async (modelId: string) =>
          await apollo.execute(GetModelVersionDocument, {
            projectId: project.id,
            modelId,
            versionId: roofVersion
          })
        const res = await getVersion(roof.id)
        expect(res).to.not.haveGraphQLErrors()
        expect(res.data!.project.model.version).to.deep.include({
          id: roofVersion,
          authorUser: { id: contributor.id },
          model: { id: roof.id },
          previewUrl: `${getServerOrigin()}/preview/${
            project.id
          }/commits/${roofVersion}`
        })
        expect(await getVersion(house.id)).to.haveGraphQLErrors('Version not found')
      })

      it('are counted for their author, and for everybody in the project', async () => {
        const countFor = async (user: BasicTestUser, authoredOnly: boolean) => {
          const res = await apollo.execute(
            GetActiveUserVersionCountDocument,
            { authoredOnly },
            { authUserId: user.id, assertNoErrors: true }
          )
          return res.data!.activeUser!.versions.totalCount
        }
        expect(await countFor(contributor, true)).to.equal(2)
        expect(await countFor(contributor, false)).to.equal(4)
        expect(await countFor(stranger, false)).to.equal(0)
      })
    })
  })

  describe('when changed', () => {
    let project: BasicTestStream
    let model: BasicTestBranch
    let versionId: string

    beforeEach(async () => {
      project = await createProject()
      model = await createModel(project, 'model')
      versionId = await createVersion(model)
    })

    const as = (user: BasicTestUser) => ({ authUserId: user.id })

    it('a model is created with a name that is free', async () => {
      const create = async (name: string) =>
        await apollo.execute(CreateNamedModelDocument, {
          input: { projectId: project.id, name, description: 'text' }
        })
      const getId = async (name: string) =>
        await apollo.execute(GetModelByNameDocument, { projectId: project.id, name })

      const res = await create('New/Model')
      expect(res).to.not.haveGraphQLErrors()
      const { id, ...rest } = res.data!.modelMutations.create
      expect(rest).to.deep.equal({ name: 'new/model', description: 'text' })

      const found = await getId('NEW/model')
      expect(found).to.not.haveGraphQLErrors()
      expect(found.data!.project.modelByName.id).to.equal(id)
      expect(await getId('other')).to.haveGraphQLErrors('Model not found')
      expect(await create('new/MODEL')).to.haveGraphQLErrors(
        'A branch with this name already exists'
      )
    })

    it('a model is found by an old name that would not be allowed now', async () => {
      const models = ['a/b', 'a\\b', 'Part', 'part', 'PART', 'İ'].map((name) => ({
        id: cryptoRandomString({ length: 10 }),
        streamId: project.id,
        authorId: owner.id,
        name,
        description: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }))
      await insertBranchesFactory({
        db: await getProjectDbClient({ projectId: project.id })
      })(models)
      for (const { id, name } of models) {
        const { data } = await apollo.execute(
          GetModelByNameDocument,
          { projectId: project.id, name },
          { assertNoErrors: true }
        )
        expect(data!.project.modelByName.id).to.equal(id)
      }
    })

    it('a model keeps its name and its project if another is not possible', async () => {
      await createModel(project, 'taken')
      const other = await createProject()
      const update = async (input: {
        name?: string
        projectId?: string
        id?: string
      }) =>
        await apollo.execute(UpdateProjectModelDocument, {
          input: { projectId: project.id, id: model.id, ...input }
        })
      expect(await update({ name: 'Taken' })).to.haveGraphQLErrors(
        'A branch with this name already exists'
      )
      expect(await update({})).to.haveGraphQLErrors(
        'Please specify a property to update'
      )
      expect(await update({ name: 'new', id: 'unknown' })).to.haveGraphQLErrors(
        'Branch not found'
      )
      expect(await update({ name: 'new', projectId: other.id })).to.haveGraphQLErrors(
        'The branch ID and stream ID do not match'
      )
      const { data } = await apollo.execute(
        GetProjectModelDocument,
        { projectId: project.id, modelId: model.id },
        { assertNoErrors: true }
      )
      expect(data!.project.model.name).to.equal('model')
    })

    it('a model gets another name', async () => {
      const input = { projectId: project.id, id: model.id, name: 'Other/Name' }
      const res = await apollo.execute(UpdateProjectModelDocument, { input })
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.modelMutations.update).to.deep.include({
        id: model.id,
        name: 'other/name'
      })
      expect(
        await apollo.execute(UpdateProjectModelDocument, { input }, as(stranger))
      ).to.haveGraphQLErrors('You do not have access to the project')
    })

    it('a model is deleted with its versions', async () => {
      const input = { projectId: project.id, id: model.id }
      expect(
        await apollo.execute(DeleteProjectModelDocument, { input }, as(stranger))
      ).to.haveGraphQLErrors('You do not have access to the project')

      const res = await apollo.execute(DeleteProjectModelDocument, { input })
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.modelMutations.delete).to.be.true
      expect(
        await apollo.execute(GetProjectModelDocument, {
          projectId: project.id,
          modelId: model.id
        })
      ).to.haveGraphQLErrors('Model not found')

      const { data } = await apollo.execute(
        GetPaginatedProjectVersionsDocument,
        { projectId: project.id },
        { assertNoErrors: true }
      )
      expect(data!.project.versions.totalCount).to.equal(0)
    })

    it('a model is not deleted by another project, or by who did not make it', async () => {
      const other = await createProject()
      const remove = async (
        input: { projectId?: string; id?: string },
        user: BasicTestUser = owner
      ) =>
        await apollo.execute(
          DeleteProjectModelDocument,
          { input: { projectId: project.id, id: model.id, ...input } },
          as(user)
        )
      expect(await remove({ id: 'unknown' })).to.haveGraphQLErrors('Model not found')
      expect(await remove({ projectId: other.id })).to.haveGraphQLErrors(
        'The branch ID and stream ID do not match'
      )
      expect(await remove({}, contributor)).to.haveGraphQLErrors(
        'You do not have enough permissions'
      )
      const main = await apollo.execute(
        GetModelByNameDocument,
        { projectId: project.id, name: 'main' },
        { assertNoErrors: true }
      )
      const { id } = main.data!.project.modelByName
      expect(await remove({ id })).to.haveGraphQLErrors(
        "The 'main' model cannot be deleted"
      )
      for (const modelId of [model.id, id]) {
        expect(
          await apollo.execute(GetProjectModelDocument, {
            projectId: project.id,
            modelId
          })
        ).to.not.haveGraphQLErrors()
      }
    })

    describe('a version', () => {
      const text = 'this message is auto generated'
      type Change = {
        what: string
        change: (
          ids: { projectId: string; versionId: string },
          user: BasicTestUser
        ) => Promise<ExecuteOperationResponse<Record<string, unknown>>>
        /** The version after the change, or nothing if it is gone */
        after: { model: string; message: string }[]
      }
      const changes: Change[] = [
        {
          what: 'gets another message',
          change: async (ids, user) =>
            await apollo.execute(
              UpdateProjectVersionDocument,
              { input: { ...ids, message: 'another' } },
              as(user)
            ),
          after: [{ model: 'model', message: 'another' }]
        },
        {
          what: 'moves to another model',
          change: async ({ projectId, versionId }, user) =>
            await apollo.execute(
              MoveProjectVersionsDocument,
              {
                input: { projectId, versionIds: [versionId], targetModelName: 'target' }
              },
              as(user)
            ),
          after: [{ model: 'target', message: text }]
        },
        {
          what: 'is deleted',
          change: async ({ projectId, versionId }, user) =>
            await apollo.execute(
              DeleteProjectVersionsDocument,
              { input: { projectId, versionIds: [versionId] } },
              as(user)
            ),
          after: []
        }
      ]

      const getVersion = async (id: string) => {
        const { data } = await apollo.execute(
          GetPaginatedProjectVersionsDocument,
          { projectId: project.id },
          { assertNoErrors: true }
        )
        return data!.project.versions.items
          .filter((item) => item.id === id)
          .map(({ model, message }) => ({ model: model.name, message }))
      }
      const unchanged = [{ model: 'model', message: text }]

      changes.forEach(({ what, change, after }) => {
        it(`${what} by its author, and by nobody else but the owner`, async () => {
          const ids = { projectId: project.id, versionId }
          expect(await change(ids, contributor)).to.haveGraphQLErrors(
            'You do not have enough permissions'
          )
          expect(await change(ids, stranger)).to.haveGraphQLErrors(
            'You do not have access to the project'
          )
          expect(await getVersion(versionId)).to.deep.equal(unchanged)

          for (const user of [contributor, owner]) {
            const id = await createVersion(model, contributor)
            const res = await change({ ...ids, versionId: id }, user)
            expect(res).to.not.haveGraphQLErrors()
            expect(await getVersion(id)).to.deep.equal(after)
          }
        })
      })

      it('moves to the model with the same name, not with a similar one', async () => {
        const names = ['level-1', 'level_1', 'levels', 'level%']
        for (const targetModelName of names) {
          const input = {
            projectId: project.id,
            versionIds: [versionId],
            targetModelName
          }
          const res = await apollo.execute(MoveProjectVersionsDocument, { input })
          expect(res).to.not.haveGraphQLErrors()
          expect(await getVersion(versionId)).to.deep.equal([
            { model: targetModelName, message: text }
          ])
        }
      })

      it('moves to a model that exists, or to a new one', async () => {
        const target = await createModel(project, 'target')
        const move = async (targetModelName: string) => {
          const input = {
            projectId: project.id,
            versionIds: [versionId],
            targetModelName
          }
          const res = await apollo.execute(MoveProjectVersionsDocument, { input })
          expect(res).to.not.haveGraphQLErrors()
          expect(await getVersion(versionId)).to.deep.equal([
            { model: targetModelName, message: text }
          ])
          return res.data!.versionMutations.moveToModel
        }
        expect(await move('target')).to.deep.equal({ id: target.id, name: 'target' })
        expect((await move('new')).id).to.not.be.oneOf([target.id, model.id])
      })
    })
  })
})
