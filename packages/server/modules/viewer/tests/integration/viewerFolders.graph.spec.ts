import { GetViewerResourcesDocument } from '@/modules/core/graph/generated/graphql'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'

describe('Folders of models in the viewer', () => {
  const owner = buildBasicTestUser()
  let apollo: TestApolloServer
  let project: BasicTestStream
  /** The names of the models and the numbers of their versions, by the ID of the version */
  const versions: Record<string, string> = {}

  before(async () => {
    await createTestUser(owner)
    apollo = await testApolloServer({ authUserId: owner.id })
    project = await createTestStream(buildBasicTestProject(), owner)
    for (const name of [
      'level_1/walls',
      'level_1/roof',
      'level-1/walls',
      'level_1/new'
    ]) {
      const model = await createTestBranch({
        branch: buildBasicTestModel({ name }),
        stream: project,
        owner
      })
      if (name.endsWith('new')) continue
      for (const number of [1, 2]) {
        const { id } = await createTestCommit({
          id: '',
          objectId: '',
          streamId: project.id,
          authorId: owner.id,
          branchId: model.id
        })
        versions[id] = `${name} ${number}`
      }
    }
  })

  const load = async (resourceIdString: string, loadedVersionsOnly: boolean) => {
    const { data } = await apollo.execute(
      GetViewerResourcesDocument,
      { projectId: project.id, resourceIdString, loadedVersionsOnly },
      { assertNoErrors: true }
    )
    return data!.project.viewerResources.map(({ identifier, items }) => ({
      identifier,
      items: items.map(({ versionId }) => versions[versionId!]).sort()
    }))
  }

  // Names do not differ by capitals
  for (const folder of ['level_1', 'Level_1/']) {
    it(`have the newest version of each model in "${folder}"`, async () => {
      const [group, ...others] = await load(`$${folder}`, true)
      expect(others).to.deep.equal([])
      expect(group.items).to.deep.equal(['level_1/roof 2', 'level_1/walls 2'])
    })

    it(`can have every version of each model in "${folder}"`, async () => {
      const [group, ...others] = await load(`$${folder}`, false)
      expect(others).to.deep.equal([])
      expect(group.items).to.deep.equal([
        'level_1/roof 1',
        'level_1/roof 2',
        'level_1/walls 1',
        'level_1/walls 2'
      ])
    })
  }

  it('have nothing if there are no such models', async () => {
    for (const loadedVersionsOnly of [true, false])
      expect(await load('$levels', loadedVersionsOnly)).to.deep.equal([])
  })
})
