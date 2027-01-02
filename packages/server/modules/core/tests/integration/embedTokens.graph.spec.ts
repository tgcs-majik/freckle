import { db } from '@/db/knex'
import { ApiTokens } from '@/modules/core/dbSchema'
import {
  CreateEmbedTokenDocument,
  GetProjectEmbedTokensDocument,
  RevokeEmbedTokenDocument,
  RevokeEmbedTokensDocument,
  TokenResourceIdentifierType
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { ExecuteOperationOptions, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'

describe('Managing embed tokens', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  const contributor = buildBasicTestUser({ name: 'contributor' })
  let apollo: TestApolloServer
  let project: BasicTestStream
  let otherProject: BasicTestStream

  before(async () => {
    await createTestUsers([owner, contributor])
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  beforeEach(async () => {
    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    otherProject = await createTestStream(buildBasicTestProject(), owner)
    await addToStream(project, contributor, Roles.Stream.Contributor)
  })

  const create = async (
    resourceIdString = 'abcdef1234',
    { id: projectId } = project,
    options?: ExecuteOperationOptions
  ) =>
    await apollo.execute(
      CreateEmbedTokenDocument,
      { token: { projectId, resourceIdString } },
      options
    )
  const createToken = async (...args: Parameters<typeof create>) => {
    const res = await create(...args)
    expect(res).to.not.haveGraphQLErrors()
    return res.data!.projectMutations.createEmbedToken.token
  }
  const idOf = (token: string) => token.slice(0, 10)
  const list = async (page?: { limit?: number; cursor?: string | null }) => {
    const { data } = await apollo.execute(
      GetProjectEmbedTokensDocument,
      { projectId: project.id, ...page },
      { assertNoErrors: true }
    )
    return data!.project.embedTokens
  }
  const exists = async (token: string) =>
    !!(await db(ApiTokens.name)
      .where({ id: idOf(token) })
      .first('id'))

  it('lists those of a project, from new to old, in pages', async () => {
    const tokens = []
    for (const model of ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc'])
      tokens.unshift({ token: await createToken(model), model })
    await createToken('dddddddddd', otherProject)

    const all = await list()
    expect(all.totalCount).to.equal(3)
    expect(all.items).to.deep.equal(
      tokens.map(({ token, model }) => ({
        tokenId: idOf(token),
        projectId: project.id,
        resourceIdString: model,
        user: { id: owner.id }
      }))
    )

    const first = await list({ limit: 2 })
    expect(first.items).to.deep.equal(all.items.slice(0, 2))
    const second = await list({ limit: 2, cursor: first.cursor })
    expect(second.items).to.deep.equal(all.items.slice(2))
    expect(await list({ limit: 2, cursor: second.cursor })).to.deep.equal({
      items: [],
      totalCount: 3,
      cursor: null
    })
    expect(await list({ limit: 0 })).to.deep.equal({
      items: [],
      totalCount: 3,
      cursor: null
    })
  })

  it('revokes one of them', async () => {
    const [token, kept] = [await createToken(), await createToken()]
    const revoke = async ({ id: projectId }: BasicTestStream) =>
      await apollo.execute(RevokeEmbedTokenDocument, { token, projectId })

    expect(await revoke(otherProject)).to.haveGraphQLErrors('Embed token not found')
    expect(await exists(token)).to.be.true

    const res = await revoke(project)
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.projectMutations.revokeEmbedToken).to.be.true
    expect(await exists(token)).to.be.false
    expect((await list()).items.map(({ tokenId }) => tokenId)).to.deep.equal([
      idOf(kept)
    ])
  })

  it('revokes all those of a project', async () => {
    const tokens = [await createToken(), await createToken()]
    const ofOther = await createToken('abcdef1234', otherProject)
    const res = await apollo.execute(RevokeEmbedTokensDocument, {
      projectId: project.id
    })
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.projectMutations.revokeEmbedTokens).to.be.true
    expect((await list()).totalCount).to.equal(0)
    expect(await Promise.all(tokens.map(exists))).to.deep.equal([false, false])
    expect(await exists(ofOther)).to.be.true
  })

  const refused: { who: string; options: () => ExecuteOperationOptions }[] = [
    { who: 'a contributor', options: () => ({ authUserId: contributor.id }) },
    {
      who: 'a token for another project',
      options: () => ({
        context: {
          resourceAccessRules: [
            { id: otherProject.id, type: TokenResourceIdentifierType.Project }
          ]
        }
      })
    }
  ]
  refused.forEach(({ who, options }) =>
    it(`is refused to ${who}`, async () => {
      const token = await createToken()
      const { id: projectId } = project
      const results = [
        await create('abcdef1234', project, options()),
        await apollo.execute(RevokeEmbedTokenDocument, { token, projectId }, options()),
        await apollo.execute(RevokeEmbedTokensDocument, { projectId }, options()),
        await apollo.execute(GetProjectEmbedTokensDocument, { projectId }, options())
      ]
      for (const res of results) {
        expect(res).to.haveGraphQLErrors({ code: 'FORBIDDEN' })
      }
      expect((await list()).items.map(({ tokenId }) => tokenId)).to.deep.equal([
        idOf(token)
      ])
    })
  )
})
