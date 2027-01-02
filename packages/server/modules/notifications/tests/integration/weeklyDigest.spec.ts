import activityModule from '@/modules/activitystream'
import {
  CreateProjectCommentReplyDocument,
  UpdateNotificationPreferencesDocument
} from '@/modules/core/graph/generated/graphql'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { NotificationType } from '@/modules/notifications/helpers/types'
import { publishNotification } from '@/modules/notifications/services/publication'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import { runScheduledTasks } from '@/test/cronHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import type { NotificationsStateManager } from '@/test/notificationsHelper'
import { buildNotificationsStateTracker } from '@/test/notificationsHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import { createTestObject } from '@/test/speckle-helpers/commitHelper'
import type { TestEmailListener } from '@/test/speckle-helpers/email'
import { createEmailListener } from '@/test/speckle-helpers/email'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor, Roles, TIME_MS } from '@speckle/shared'
import { expect } from 'chai'

describe('Digest of a week @notifications', () => {
  const owner = buildBasicTestUser({ role: Roles.Server.Admin })
  const silent = buildBasicTestUser()
  const idle = buildBasicTestUser()
  const house = buildBasicTestProject({ name: 'house' })
  const bridge = buildBasicTestProject({ name: 'bridge' })
  const empty = buildBasicTestProject({ name: 'empty' })
  const enabled = process.env.WEEKLY_DIGEST_ENABLED
  let emails: TestEmailListener
  let notifications: NotificationsStateManager

  const restart = async () => {
    await activityModule.shutdown!()
    await activityModule.init!({ isInitial: true } as Parameters<
      NonNullable<typeof activityModule.init>
    >[0])
  }

  before(async () => {
    await beforeEachContext()
    await createTestUser(owner)
    await createTestUsers([silent, idle])
    await createTestStream(house, owner)
    await createTestStream(bridge, silent)
    await createTestStream(empty, silent)

    const apollo = await testApolloServer()
    const createThread = async (
      project: BasicTestStream,
      user: BasicTestUser,
      replies: number
    ) => {
      const { id: threadId } = await createTestComment({
        userId: user.id,
        projectId: project.id,
        objectId: await createTestObject({ projectId: project.id })
      })
      for (let i = 0; i < replies; i++) {
        await apollo.execute(
          CreateProjectCommentReplyDocument,
          {
            input: {
              projectId: project.id,
              threadId,
              content: { doc: RichTextEditor.convertBasicStringToDocument('reply') }
            }
          },
          { authUserId: user.id, assertNoErrors: true }
        )
      }
    }
    await createThread(house, owner, 1)
    await createThread(house, owner, 2)
    await createThread(bridge, silent, 1)
    await apollo.execute(
      UpdateNotificationPreferencesDocument,
      { preferences: { activityDigest: { email: false } } },
      { authUserId: silent.id, assertNoErrors: true }
    )

    emails = await createEmailListener()
    notifications = buildNotificationsStateTracker()
  })

  after(async () => {
    notifications.destroy()
    await emails.destroy()
    if (enabled === undefined) delete process.env.WEEKLY_DIGEST_ENABLED
    else process.env.WEEKLY_DIGEST_ENABLED = enabled
    await restart()
  })

  afterEach(() => {
    emails.reset()
  })

  it('goes to everybody who did something and wants it', async () => {
    process.env.WEEKLY_DIGEST_ENABLED = 'true'
    let handled = 0
    const bothHandled = notifications.waitForAck(() => ++handled === 2)
    await runScheduledTasks(restart)
    await bothHandled

    const sent = emails.getSends()
    expect(sent.map((e) => e.to)).to.deep.equal([owner.email.toLowerCase()])
    expect(sent[0].subject).to.equal('Speckle weekly digest')
    expect(sent[0].text).to.include('The most active comment was on house stream')
    expect(sent[0].text).to.include('It received 2 replies')
    expect(sent[0].text).to.not.include('bridge')
  })

  const digest = async (
    targetUserId: string,
    streamIds: string[],
    end = new Date()
  ) => {
    const id = await publishNotification(NotificationType.ActivityDigest, {
      targetUserId,
      data: { streamIds, start: new Date(+end - TIME_MS.day), end }
    })
    const { err } = await notifications.waitForMsgAck(id)
    expect(err).to.equal(undefined)
  }

  it('can be about what others did', async () => {
    await digest(idle.id, [bridge.id])
    expect(emails.getSends().map((e) => e.to)).to.deep.equal([idle.email.toLowerCase()])
  })

  it('is not sent when there is nothing to tell', async () => {
    await digest(idle.id, [house.id], new Date(2000, 1))
    await digest('nobody', [house.id])
    // Something happened in it, but nothing that is worth an email
    await digest(idle.id, [empty.id])
    expect(emails.getSends()).to.have.length(0)
  })
})
