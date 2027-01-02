import {
  ArchiveProjectCommentDocument,
  BroadcastCommentThreadActivityDocument,
  BroadcastUserViewerActivityDocument,
  BroadcastViewerUserActivityDocument,
  CreateProjectCommentDocument,
  OnCommentActivityDocument,
  OnCommentThreadActivityDocument,
  OnProjectCommentsUpdatedDocument,
  OnUserViewerActivityDocument,
  OnViewerUserActivityDocument,
  ViewerUserActivityStatus
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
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
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'

describe('Live updates about comments', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  const reader = buildBasicTestUser({ name: 'reader' })
  const stranger = buildBasicTestUser({ name: 'stranger' })
  let apollo: TestApolloServer
  let server: TestApolloSubscriptionServer
  let readerClient: TestApolloSubscriptionClient
  let strangerClient: TestApolloSubscriptionClient
  let ownerClient: TestApolloSubscriptionClient
  let project: BasicTestStream
  let house: BasicTestBranch
  let garden: BasicTestBranch
  let houseVersion: BasicTestCommit
  let gardenVersion: BasicTestCommit

  before(async () => {
    await createTestUsers([owner, reader, stranger])
    apollo = await testApolloServer({ authUserId: owner.id })
    server = await testApolloSubscriptionServer()
    const clientOf = async (user: BasicTestUser) =>
      await server.buildClient({ authUserId: user.id })
    readerClient = await clientOf(reader)
    strangerClient = await clientOf(stranger)
    ownerClient = await clientOf(owner)

    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    await addToStream(project, reader, Roles.Stream.Reviewer)
    const createModel = async (name: string) =>
      await createTestBranch({
        branch: buildBasicTestModel({ name }),
        stream: project,
        owner
      })
    const createVersion = async (model: BasicTestBranch) =>
      await createTestCommit({
        id: '',
        objectId: '',
        streamId: project.id,
        authorId: owner.id,
        branchId: model.id
      })
    house = await createModel('house')
    garden = await createModel('garden')
    houseVersion = await createVersion(house)
    gardenVersion = await createVersion(garden)
  })

  after(() => {
    server.quit()
  })

  const createThread = async (resourceIdString: string) => {
    const input = {
      projectId: project.id,
      resourceIdString,
      content: { doc: RichTextEditor.convertBasicStringToDocument('text') }
    }
    const res = await apollo.execute(
      CreateProjectCommentDocument,
      { input },
      { assertNoErrors: true }
    )
    return res.data!.commentMutations.create.id
  }
  const archiveThread = async (commentId: string, archived = true) =>
    await apollo.execute(
      ArchiveProjectCommentDocument,
      { input: { projectId: project.id, commentId, archived } },
      { assertNoErrors: true }
    )

  describe('to everybody who looks at the same models', () => {
    const listen = async (client: TestApolloSubscriptionClient, resources: string) =>
      await client.subscribe(OnProjectCommentsUpdatedDocument, {
        target: { projectId: project.id, resourceIdString: resources }
      })

    it('tell of a new thread, and of one that is archived or opened again', async () => {
      const inHouse = await listen(readerClient, house.id)
      const inGarden = await listen(readerClient, garden.id)
      const anywhere = await listen(readerClient, '')
      const ofStranger = await listen(strangerClient, house.id)
      await readerClient.waitForReadiness()
      await strangerClient.waitForReadiness()

      const expected: unknown[] = []
      const expectNext = async (update: unknown) => {
        expected.push(update)
        for (const listener of [inHouse, anywhere]) {
          await listener.waitForMessage({
            predicate: () => listener.getMessages().length >= expected.length
          })
          expect(
            listener.getMessages().map(({ data }) => data!.projectCommentsUpdated)
          ).to.deep.equal(expected)
        }
      }
      const id = await createThread(house.id)
      await expectNext({ type: 'CREATED', id, comment: { id } })
      await archiveThread(id)
      await expectNext({ type: 'ARCHIVED', id, comment: null })
      await archiveThread(id, false)
      await expectNext({ type: 'CREATED', id, comment: { id } })
      await inGarden.waitForTimeout()
      await ofStranger.waitForTimeout()
    })
  })

  describe('to everybody who looks at the same models: what others do', () => {
    const activity = (sessionId: string) => ({
      userName: 'owner',
      sessionId,
      status: ViewerUserActivityStatus.Viewing
    })
    const broadcast = async (user = owner) =>
      await apollo.execute(
        BroadcastViewerUserActivityDocument,
        {
          projectId: project.id,
          resourceIdString: house.id,
          message: activity('session')
        },
        { authUserId: user.id }
      )
    const listen = async (
      client: TestApolloSubscriptionClient,
      target: { projectId?: string; resourceIdString?: string },
      sessionId?: string
    ) =>
      await client.subscribe(OnViewerUserActivityDocument, {
        target: { projectId: project.id, resourceIdString: house.id, ...target },
        sessionId
      })

    it('tell who it is', async () => {
      const inHouse = await listen(readerClient, {}, 'another session')
      await readerClient.waitForReadiness()
      const res = await broadcast()
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.broadcastViewerUserActivity).to.be.true

      const message = await inHouse.waitForMessage()
      expect(message.data!.viewerUserActivityBroadcasted).to.deep.equal({
        ...activity('session'),
        userId: owner.id,
        user: { id: owner.id }
      })
    })

    it('tell nobody else', async () => {
      const listeners = [
        await listen(ownerClient, {}, 'session'),
        await listen(readerClient, { resourceIdString: garden.id }),
        await listen(readerClient, { resourceIdString: ' ' }),
        await listen(readerClient, { projectId: 'another' }),
        await listen(strangerClient, {})
      ]
      await Promise.all(
        [ownerClient, readerClient, strangerClient].map((c) => c.waitForReadiness())
      )
      expect(await broadcast()).to.not.haveGraphQLErrors()
      await Promise.all(listeners.map((listener) => listener.waitForTimeout()))
    })

    it('can not be sent by somebody without access', async () => {
      expect(await broadcast(stranger)).to.haveGraphQLErrors(
        'You do not have access to the project'
      )
    })
  })

  describe('to older clients', () => {
    it('tell of a new thread in the project or in some versions', async () => {
      const listen = async (
        client: TestApolloSubscriptionClient,
        resourceIds?: (string | null)[]
      ) =>
        await client.subscribe(OnCommentActivityDocument, {
          projectId: project.id,
          resourceIds
        })
      const told = [
        await listen(readerClient),
        await listen(readerClient, [null, gardenVersion.id, houseVersion.id])
      ]
      const notTold = [
        await listen(readerClient, [gardenVersion.id]),
        await listen(readerClient, ['aaaaaaaaaa']),
        await listen(strangerClient)
      ]
      await readerClient.waitForReadiness()
      await strangerClient.waitForReadiness()

      const id = await createThread(house.id)
      for (const listener of told) {
        const message = await listener.waitForMessage()
        expect(message.data!.commentActivity).to.deep.equal({
          type: 'comment-added',
          comment: { id }
        })
      }
      await Promise.all(notTold.map((listener) => listener.waitForTimeout()))
    })

    it('tell what happens in a thread', async () => {
      const commentId = await createThread(house.id)
      const other = await createThread(house.id)
      const listen = async (client: TestApolloSubscriptionClient, id: string) =>
        await client.subscribe(OnCommentThreadActivityDocument, {
          projectId: project.id,
          commentId: id
        })
      const inThread = await listen(readerClient, commentId)
      const inOther = await listen(readerClient, other)
      const ofStranger = await listen(strangerClient, commentId)
      await readerClient.waitForReadiness()
      await strangerClient.waitForReadiness()

      const data = { isTyping: true }
      await apollo.execute(
        BroadcastCommentThreadActivityDocument,
        { projectId: project.id, commentId, data },
        { assertNoErrors: true }
      )
      await inThread.waitForMessage()
      await archiveThread(commentId)
      await archiveThread(commentId, false)

      await inThread.waitForMessage({
        predicate: () => inThread.getMessages().length >= 3
      })
      expect(
        inThread.getMessages().map((message) => message.data!.commentThreadActivity)
      ).to.have.deep.members([
        { type: 'reply-typing-status', data },
        { type: 'comment-archived', data: null },
        { type: 'comment-added', data: null }
      ])
      await Promise.all([inOther.waitForTimeout(), ofStranger.waitForTimeout()])
    })

    it('tell what others look at', async () => {
      const listen = async (client: TestApolloSubscriptionClient, resourceId: string) =>
        await client.subscribe(OnUserViewerActivityDocument, {
          projectId: project.id,
          resourceId
        })
      const inHouse = await listen(readerClient, houseVersion.id)
      const notTold = [
        await listen(readerClient, gardenVersion.id),
        await listen(ownerClient, houseVersion.id),
        await listen(strangerClient, houseVersion.id)
      ]
      await Promise.all(
        [ownerClient, readerClient, strangerClient].map((c) => c.waitForReadiness())
      )

      const data = { camera: [1, 2, 3] }
      await apollo.execute(
        BroadcastUserViewerActivityDocument,
        { projectId: project.id, resourceId: houseVersion.id, data },
        { assertNoErrors: true }
      )
      const message = await inHouse.waitForMessage()
      expect(message.data!.userViewerActivity).to.deep.equal(data)
      await Promise.all(notTold.map((listener) => listener.waitForTimeout()))
    })
  })
})
