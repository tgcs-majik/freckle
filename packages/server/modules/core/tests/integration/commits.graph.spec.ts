import {
  DeleteCommitDocument,
  GetCommitContentDocument,
  OnUserStreamCommitUpdatedDocument,
  ReadOwnCommitsDocument,
  ReceiveCommitDocument,
  UpdateCommitDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer, testApolloSubscriptionServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'

/** Older connectors use this part of the API */
describe('Commits in the old API', () => {
  const owner = buildBasicTestUser()
  const author = buildBasicTestUser()
  const colleague = buildBasicTestUser()
  const stream = buildBasicTestProject({ isPublic: false })
  const house = buildBasicTestModel({ name: 'house' })
  const roof = buildBasicTestModel({ name: 'roof' })
  let apollo: TestApolloServer
  let id: string

  const as = (user: BasicTestUser) => ({ authUserId: user.id })

  before(async () => {
    await createTestUsers([owner, author, colleague])
    apollo = await testApolloServer(as(author))
    await createTestStream(stream, owner)
    await addToStream(stream, author, Roles.Stream.Contributor)
    await addToStream(stream, colleague, Roles.Stream.Contributor)
    for (const branch of [house, roof])
      await createTestBranch({ branch, stream, owner })
  })

  const create = async () => {
    const commit = await createTestCommit({
      id: '',
      objectId: '',
      streamId: stream.id,
      authorId: author.id,
      branchId: house.id,
      message: 'old'
    })
    return commit.id
  }

  beforeEach(async () => {
    id = await create()
  })

  const read = async (commitId = id) => {
    const { data } = await apollo.execute(
      GetCommitContentDocument,
      { streamId: stream.id, commitId },
      { assertNoErrors: true }
    )
    return data!.stream!.commit
  }
  const update = (
    change: { message?: string; newBranchName?: string },
    user = author,
    commitId = id
  ) =>
    apollo.execute(
      UpdateCommitDocument,
      { commit: { streamId: stream.id, id: commitId, ...change } },
      as(user)
    )

  it('get another message or branch, or both, from their author and the owner', async () => {
    const steps = [
      [author, { message: 'new' }, { message: 'new', branchName: 'house' }],
      [owner, { newBranchName: 'roof' }, { message: 'new', branchName: 'roof' }],
      [
        author,
        { newBranchName: 'house', message: 'newer' },
        { message: 'newer', branchName: 'house' }
      ]
    ] as const
    for (const [user, change, expected] of steps) {
      const res = await update(change, user)
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.commitUpdate).to.equal(true)
      expect(await read()).to.deep.include(expected)
    }
  })

  it('stay as they are if the change is not possible', async () => {
    const before = await read()
    expect(await update({})).to.haveGraphQLErrors('Nothing to update')
    expect(await update({ newBranchName: 'garden' })).to.haveGraphQLErrors(
      'Failed to update commit branch'
    )
    expect(await update({ message: 'new' }, colleague)).to.haveGraphQLErrors()
    expect(await update({ message: 'new' }, author, 'unknown')).to.haveGraphQLErrors()
    expect(await read()).to.deep.equal(before)
  })

  it('are deleted by their author only', async () => {
    const remove = (user: BasicTestUser) =>
      apollo.execute(
        DeleteCommitDocument,
        { commit: { streamId: stream.id, id } },
        as(user)
      )
    for (const user of [owner, colleague]) {
      expect(await remove(user)).to.haveGraphQLErrors()
    }
    expect(await read()).to.have.property('id', id)

    const res = await remove(author)
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.commitDelete).to.equal(true)
    expect(await read()).to.equal(null)
  })

  it('must exist to be received', async () => {
    const receive = (commitId: string) =>
      apollo.execute(ReceiveCommitDocument, {
        input: { streamId: stream.id, commitId, sourceApplication: 'tests' }
      })
    expect((await receive(id)).data!.commitReceive).to.equal(true)
    expect(await receive('unknown')).to.haveGraphQLErrors('Failed to find commit')
  })

  it('come in pages that are not too long', async () => {
    const list = (limit: number) => apollo.execute(ReadOwnCommitsDocument, { limit })
    expect(await list(100)).to.not.haveGraphQLErrors()
    expect(await list(101)).to.haveGraphQLErrors('Cannot return more than 100 items')
  })

  it('can be followed one at a time, or all of a stream', async () => {
    const other = await create()
    const server = await testApolloSubscriptionServer()
    try {
      const client = await server.buildClient(as(colleague))
      const seen: string[] = []
      const listen = (name: string, commitId?: string) =>
        client.subscribe(
          OnUserStreamCommitUpdatedDocument,
          { streamId: stream.id, commitId },
          ({ data }) => {
            seen.push(`${name}: ${data!.commitUpdated!.message}`)
          }
        )
      const one = await listen('one', id)
      const all = await listen('all')
      await client.waitForReadiness()

      await update({ message: 'first' }, author, other)
      await update({ message: 'second' })
      await all.waitForMessage({
        predicate: ({ data }) => data!.commitUpdated!.message === 'second'
      })
      await one.waitForMessage()
      expect(seen).to.have.members(['all: first', 'all: second', 'one: second'])
    } finally {
      server.quit()
    }
  })
})
