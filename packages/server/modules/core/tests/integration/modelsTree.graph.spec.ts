import {
  GetModelChildrenTreeDocument,
  GetProjectModelsTreeDocument
} from '@/modules/core/graph/generated/graphql'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'

describe('The tree of models', () => {
  let me: BasicTestUser
  let project: BasicTestStream
  let apollo: TestApolloServer

  before(async () => {
    me = await createTestUser(buildBasicTestUser())
    project = await createTestStream(buildBasicTestProject(), me)
    apollo = await testApolloServer({ authUserId: me.id })

    const names = [
      'house/ground floor',
      'house/first floor/kitchen',
      "bob's barn/loft",
      'what?/ever',
      'a.b/inside',
      'axb/other',
      '50%/half',
      '[x](y){z}/brackets'
    ]
    // One after the other, because the tree is sorted by time
    for (const name of names)
      await createTestBranch({
        branch: buildBasicTestModel({ name }),
        stream: project,
        owner: me
      })
  })

  const childrenOf = async (fullName: string) => {
    const res = await apollo.execute(
      GetModelChildrenTreeDocument,
      { projectId: project.id, fullName },
      { assertNoErrors: true }
    )
    return res.data!.project.modelChildrenTree
  }

  ;[
    { parent: 'house', children: ['house/first floor', 'house/ground floor'] },
    { parent: '/House/', children: ['house/first floor', 'house/ground floor'] },
    { parent: 'house/first floor', children: ['house/first floor/kitchen'] },
    { parent: 'house/ground floor', children: [] },
    { parent: 'unknown', children: [] },
    { parent: "bob's barn", children: ["bob's barn/loft"] },
    { parent: 'what?', children: ['what?/ever'] },
    { parent: 'a.b', children: ['a.b/inside'] },
    { parent: '50%', children: ['50%/half'] },
    { parent: '[x](y){z}', children: ['[x](y){z}/brackets'] },
    { parent: "x', 'i' --", children: [] }
  ].forEach(({ parent, children }) => {
    it(`has the children of "${parent}"`, async () => {
      const items = await childrenOf(parent)
      expect(items.map((item) => item.fullName)).to.deep.equal(children)
    })
  })

  it('does not take the children of a model with a similar name', async () => {
    const stream = await createTestStream(buildBasicTestProject(), me)
    for (const name of ['level_1', 'level-1/part'])
      await createTestBranch({
        branch: buildBasicTestModel({ name }),
        stream,
        owner: me
      })
    const { data } = await apollo.execute(
      GetProjectModelsTreeDocument,
      { projectId: stream.id, filter: { search: 'level' } },
      { assertNoErrors: true }
    )
    expect(
      data!.project.modelsTree.items.map(({ fullName, hasChildren }) => ({
        fullName,
        hasChildren
      }))
    ).to.deep.equal([
      { fullName: 'level-1/part', hasChildren: false },
      { fullName: 'level_1', hasChildren: false }
    ])
  })

  it('knows which children have children', async () => {
    expect(await childrenOf('house')).to.deep.equal([
      { name: 'first floor', fullName: 'house/first floor', hasChildren: true },
      { name: 'ground floor', fullName: 'house/ground floor', hasChildren: false }
    ])
  })

  it('has the children of every item at the top', async () => {
    const res = await apollo.execute(
      GetProjectModelsTreeDocument,
      { projectId: project.id },
      { assertNoErrors: true }
    )
    const { items, totalCount } = res.data!.project.modelsTree
    expect(totalCount).to.equal(7)
    expect(
      items.map((item) => [item.fullName, item.children.map((c) => c.fullName)])
    ).to.deep.equal([
      ['[x](y){z}', ['[x](y){z}/brackets']],
      ['50%', ['50%/half']],
      ['axb', ['axb/other']],
      ['a.b', ['a.b/inside']],
      ['what?', ['what?/ever']],
      ["bob's barn", ["bob's barn/loft"]],
      ['house', ['house/first floor', 'house/ground floor']]
    ])
  })
})
