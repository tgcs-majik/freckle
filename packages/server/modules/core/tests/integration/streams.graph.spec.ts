import {
  DeleteProjectDocument,
  GetOwnStreamsDocument,
  GetStreamBranchDocument,
  GetStreamCommitDocument,
  GetStreamCommitsDocument,
  OnPreviewGeneratedDocument,
  OnProjectUpdatedDocument,
  OnStreamDeletedDocument,
  OnUserProjectsUpdatedDocument,
  OnUserStreamRemovedDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { ProjectSubscriptions, publish } from '@/modules/shared/utils/subscriptions'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type {
  TestApolloServer,
  TestApolloSubscriptionClient,
  TestApolloSubscriptionServer
} from '@/test/graphqlHelper'
import { testApolloServer, testApolloSubscriptionServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { wait } from '@speckle/shared'
import { expect } from 'chai'

/** Older connectors use this part of the API: streams, branches and commits */
describe('Streams in the old API', () => {
  const avatar = 'data:image/png;base64,iVBORw0KGgo='
  const owner = buildBasicTestUser({ name: 'owner', avatar })
  const reader = buildBasicTestUser({ name: 'reader' })
  const stranger = buildBasicTestUser({ name: 'stranger' })
  let apollo: TestApolloServer

  before(async () => {
    await createTestUsers([owner, reader, stranger])
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  const createStream = async (name?: string) => {
    const stream = await createTestStream(
      buildBasicTestProject({ isPublic: false, ...(name ? { name } : {}) }),
      owner
    )
    await addToStream(stream, reader, Roles.Stream.Reviewer)
    return stream
  }
  const createBranch = async (stream: BasicTestStream, name: string) =>
    await createTestBranch({ branch: buildBasicTestModel({ name }), stream, owner })
  const createCommit = async (branch: BasicTestBranch) => {
    const { id } = await createTestCommit({
      id: '',
      objectId: '',
      streamId: branch.streamId,
      authorId: owner.id,
      branchId: branch.id
    })
    return id
  }

  describe('when read', () => {
    let stream: BasicTestStream
    let branch: BasicTestBranch
    /** From new to old */
    let commits: string[]

    before(async () => {
      stream = await createStream()
      branch = await createBranch(stream, 'house')
      commits = []
      for (let i = 0; i < 3; i++) commits.unshift(await createCommit(branch))
    })

    const getCommit = async (commitId?: string, streamId = stream.id) =>
      await apollo.execute(GetStreamCommitDocument, { streamId, commitId })
    const getCommits = async (page: { limit: number; cursor?: string | null }) => {
      const { data } = await apollo.execute(
        GetStreamCommitsDocument,
        { streamId: stream.id, ...page },
        { assertNoErrors: true }
      )
      const { items, ...rest } = data!.stream!.commits!
      return { ...rest, ids: items!.map(({ id }) => id) }
    }

    it('have commits, from new to old, in pages', async () => {
      const first = await getCommits({ limit: 2 })
      expect(first.totalCount).to.equal(3)
      expect(first.ids).to.deep.equal(commits.slice(0, 2))
      const second = await getCommits({ limit: 2, cursor: first.cursor })
      expect(second.ids).to.deep.equal(commits.slice(2))

      const streamId = stream.id
      const res = await apollo.execute(GetStreamCommitsDocument, {
        streamId,
        limit: 101
      })
      expect(res).to.haveGraphQLErrors('Cannot return more than 100 items')
    })

    it('have one commit with its author, its branch and its stream', async () => {
      const res = await getCommit(commits[2])
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.stream!.commit).to.deep.equal({
        id: commits[2],
        authorId: owner.id,
        authorName: owner.name,
        authorAvatar: avatar,
        branchName: 'house',
        branch: { id: branch.id, name: 'house' },
        stream: { id: stream.id }
      })
    })

    it('give the newest commit when none is named', async () => {
      const res = await getCommit()
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.stream!.commit!.id).to.equal(commits[0])

      const empty = await createStream()
      expect(await getCommit(undefined, empty.id)).to.haveGraphQLErrors(
        'there are no commits in this stream'
      )
    })

    it('have branches by name or by id, if it is their own', async () => {
      const getBranch = async (name: string, limit = 25) => {
        const res = await apollo.execute(GetStreamBranchDocument, {
          streamId: stream.id,
          name,
          limit
        })
        expect(res).to.not.haveGraphQLErrors()
        return res.data!.stream!.branch
      }
      const expected = {
        id: branch.id,
        name: 'house',
        author: { id: owner.id },
        commits: { totalCount: 3, items: commits.map((id) => ({ id })) }
      }
      expect(await getBranch('house')).to.deep.equal(expected)
      expect(await getBranch(branch.id)).to.deep.equal(expected)
      expect(await getBranch('house', 0)).to.deep.equal({
        ...expected,
        commits: { totalCount: 3, items: [] }
      })

      expect(await getBranch('garden')).to.be.null
      const ofAnother = await createBranch(await createStream(), 'garden')
      expect(await getBranch(ofAnother.id)).to.be.null
    })

    it('are listed by name, in pages, or only counted', async () => {
      const list = async (args: {
        query?: string
        limit: number
        cursor?: string | null
      }) => {
        const { data } = await apollo.execute(GetOwnStreamsDocument, args, {
          assertNoErrors: true
        })
        const { items, ...rest } = data!.streams!
        return { ...rest, ids: items!.map(({ id }) => id) }
      }
      const older = await createStream('A tower of glass')
      const newer = await createStream('Another TOWER')

      const first = await list({ query: 'tower', limit: 1 })
      expect(first.ids).to.deep.equal([newer.id])
      expect(first.totalCount).to.equal(2)
      const second = await list({ query: 'tower', limit: 1, cursor: first.cursor })
      expect(second.ids).to.deep.equal([older.id])

      const { totalCount } = await list({ limit: 50 })
      expect(totalCount).to.be.greaterThan(2)
      expect(await list({ limit: 0 })).to.deep.equal({
        totalCount,
        cursor: null,
        ids: []
      })
    })
  })

  describe('with live updates', () => {
    let server: TestApolloSubscriptionServer
    let readerClient: TestApolloSubscriptionClient
    let strangerClient: TestApolloSubscriptionClient
    let stream: BasicTestStream

    beforeEach(async () => {
      stream = await createStream()
      server = await testApolloSubscriptionServer()
      const clientOf = async ({ id }: BasicTestUser) =>
        await server.buildClient({ authUserId: id })
      readerClient = await clientOf(reader)
      strangerClient = await clientOf(stranger)
    })

    afterEach(() => {
      server.quit()
    })

    it('tell those who could read a project that it is deleted', async () => {
      const open = await createTestStream(buildBasicTestProject(), owner)
      const other = await createStream()
      const clients = { reader: readerClient, stranger: strangerClient }
      const messages: string[] = []
      for (const [who, client] of Object.entries(clients)) {
        const add = (what: string) => messages.push(`${who}: ${what}`)
        for (const [name, { id }] of Object.entries({ closed: stream, open, other })) {
          await client.subscribe(OnStreamDeletedDocument, { streamId: id }, (res) => {
            add(`${name} stream ${res.data?.streamDeleted?.streamId === id}`)
          })
          await client.subscribe(OnProjectUpdatedDocument, { projectId: id }, (res) => {
            add(`${name} project ${res.data?.projectUpdated.type}`)
          })
        }
        await client.subscribe(OnUserStreamRemovedDocument, {}, (res) => {
          add(`own stream ${res.data?.userStreamRemoved?.id === stream.id}`)
        })
        await client.subscribe(OnUserProjectsUpdatedDocument, {}, (res) => {
          add(`own project ${res.data?.userProjectsUpdated.type}`)
        })
        await client.waitForReadiness()
      }

      for (const { id } of [stream, open])
        await apollo.execute(DeleteProjectDocument, { id }, { assertNoErrors: true })
      await wait(500)

      expect(messages).to.have.members([
        'reader: closed stream true',
        'reader: closed project DELETED',
        'reader: own stream true',
        'reader: own project REMOVED',
        'reader: open stream true',
        'reader: open project DELETED',
        'stranger: open stream true',
        'stranger: open project DELETED'
      ])
    })

    it('tell those who can read a stream of a new picture', async () => {
      const other = await createStream()
      const listen = async (client: TestApolloSubscriptionClient, { id } = stream) =>
        await client.subscribe(OnPreviewGeneratedDocument, { projectId: id })
      const ofReader = await listen(readerClient)
      const ofOther = await listen(readerClient, other)
      const ofStranger = await listen(strangerClient)
      await readerClient.waitForReadiness()
      await strangerClient.waitForReadiness()

      const payload = { projectId: stream.id, versionId: 'version', objectId: 'object' }
      await publish(ProjectSubscriptions.ProjectVersionsPreviewGenerated, {
        projectVersionsPreviewGenerated: payload
      })

      const message = await ofReader.waitForMessage()
      expect(message).to.not.haveGraphQLErrors()
      expect(message.data!.projectVersionsPreviewGenerated).to.deep.equal(payload)
      await ofOther.waitForTimeout()
      await ofStranger.waitForTimeout()
    })
  })
})
