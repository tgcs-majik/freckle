import { db } from '@/db/knex'
import type { StreamAccessRequestRecord } from '@/modules/accessrequests/repositories'
import {
  AccessRequestType,
  createNewRequestFactory,
  generateId
} from '@/modules/accessrequests/repositories'
import { CreateProjectCommentReplyDocument } from '@/modules/core/graph/generated/graphql'
import { updateUserServerRoleFactory } from '@/modules/core/repositories/users'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { NotificationValidationError } from '@/modules/notifications/errors'
import { NotificationType } from '@/modules/notifications/helpers/types'
import type {
  MentionedInCommentData,
  NotificationHandler,
  NotificationTypeMessageMap
} from '@/modules/notifications/helpers/types'
import mentionedInComment from '@/modules/notifications/services/handlers/mentionedInComment'
import newStreamAccessRequest from '@/modules/notifications/services/handlers/newStreamAccessRequest'
import streamAccessRequestApproved from '@/modules/notifications/services/handlers/streamAccessRequestApproved'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import { createTestObject } from '@/test/speckle-helpers/commitHelper'
import type { TestEmailListener } from '@/test/speckle-helpers/email'
import { createEmailListener } from '@/test/speckle-helpers/email'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { RichTextEditor, Roles } from '@speckle/shared'
import { expect } from 'chai'

/** Things can change between the moment that a notification is asked for and when it is sent */
describe('Notifications that are out of date @notifications', () => {
  const owner = buildBasicTestUser({ role: Roles.Server.Admin })
  const requester = buildBasicTestUser()
  const archived = buildBasicTestUser()
  const project = buildBasicTestProject()
  const otherProject = buildBasicTestProject()
  const nobody = 'nobody'
  const nothing = 'nothing'

  const mention: MentionedInCommentData = {
    threadId: '',
    commentId: '',
    authorId: '',
    streamId: ''
  }
  let objectId: string
  let replyId: string
  let commentElsewhere: string
  let request: StreamAccessRequestRecord
  let requestElsewhere: StreamAccessRequestRecord
  let emails: TestEmailListener

  before(async () => {
    await beforeEachContext()
    await createTestUser(owner)
    await createTestUsers([requester, archived])
    await updateUserServerRoleFactory({ db })({
      userId: archived.id,
      role: Roles.Server.ArchivedUser
    })
    await createTestStream(project, owner)
    await createTestStream(otherProject, owner)

    const comment = async (projectId: string) => {
      objectId = await createTestObject({ projectId })
      return (await createTestComment({ userId: owner.id, projectId, objectId })).id
    }
    commentElsewhere = await comment(otherProject.id)
    mention.threadId = mention.commentId = await comment(project.id)
    mention.authorId = owner.id
    mention.streamId = project.id

    const apollo = await testApolloServer({ authUserId: owner.id })
    const reply = await apollo.execute(
      CreateProjectCommentReplyDocument,
      {
        input: {
          projectId: project.id,
          threadId: mention.threadId,
          content: { doc: RichTextEditor.convertBasicStringToDocument('reply') }
        }
      },
      { assertNoErrors: true }
    )
    replyId = reply.data!.commentMutations.reply.id

    const ask = (resourceId: string) =>
      createNewRequestFactory({ db })<AccessRequestType.Stream, string>({
        id: generateId(),
        requesterId: requester.id,
        resourceType: AccessRequestType.Stream,
        resourceId
      })
    request = await ask(project.id)
    requestElsewhere = await ask(nothing)

    emails = await createEmailListener()
  })

  after(async () => {
    await emails.destroy()
  })

  afterEach(() => {
    emails.reset()
  })

  const notify = async <T extends NotificationType>(
    handler: NotificationHandler<NotificationTypeMessageMap[T]>,
    type: T,
    targetUserId: string,
    data: NotificationTypeMessageMap[T]['data']
  ) => {
    const message = { type, targetUserId, data } as NotificationTypeMessageMap[T]
    await handler(message, {} as Parameters<typeof handler>[1])
  }

  const expectRefusal = async (send: () => Promise<void>, message: string) => {
    const error = await expectToThrow(send)
    expect(error).to.be.instanceOf(NotificationValidationError)
    expect(error.message).to.include(message)
    expect(emails.getSends()).to.have.length(0)
  }

  describe('about a mention', () => {
    const send = (change: Partial<MentionedInCommentData> = {}, to = requester.id) =>
      notify(mentionedInComment, NotificationType.MentionedInComment, to, {
        ...mention,
        ...change
      })

    it('are sent while everything is there', async () => {
      await send()
      await send({ commentId: replyId })
      const sent = emails.getSends()
      const address = requester.email.toLowerCase()
      expect(sent.map((e) => e.to)).to.deep.equal([address, address])
      for (const { text } of sent) {
        expect(text).to.include(
          `/streams/${project.id}/objects/${objectId}?cId=${mention.threadId}`
        )
      }
    })

    for (const [what, change, message] of [
      ['an unknown author', () => ({ authorId: nobody }), 'author'],
      ['an archived author', () => ({ authorId: archived.id }), 'author'],
      ['a project that is gone', () => ({ streamId: nothing }), 'stream'],
      ['a thread that is gone', () => ({ threadId: nothing }), 'thread comment'],
      [
        'a thread of another project',
        () => ({ threadId: commentElsewhere }),
        'thread comment'
      ],
      ['a comment that is gone', () => ({ commentId: nothing }), 'mention comment'],
      [
        'a comment of another project',
        () => ({ commentId: commentElsewhere }),
        'mention comment'
      ],
      ['a reply instead of a thread', () => ({ threadId: replyId }), 'might be a reply']
    ] as const) {
      it(`are not sent with ${what}`, async () => {
        await expectRefusal(() => send(change()), message)
      })
    }

    it('are not sent to who is archived or unknown', async () => {
      await expectRefusal(() => send({}, archived.id), 'target user')
      await expectRefusal(() => send({}, nobody), 'target user')
    })
  })

  describe('about somebody who asks for access', () => {
    const send = (to: string, requestId: string) =>
      notify(newStreamAccessRequest, NotificationType.NewStreamAccessRequest, to, {
        requestId
      })

    it('are not sent without the request, the project or the user', async () => {
      await expectRefusal(() => send(owner.id, nothing), 'access request')
      await expectRefusal(() => send(owner.id, requestElsewhere.id), 'stream')
      await expectRefusal(() => send(nobody, request.id), 'Nonexistant user')
    })

    it('are sent to owners only', async () => {
      await expectRefusal(() => send(requester.id, request.id), 'Only stream owners')
      await send(owner.id, request.id)
      expect(emails.getSends().map((e) => e.to)).to.deep.equal([
        owner.email.toLowerCase()
      ])
    })
  })

  describe('about access that was given', () => {
    const send = (
      to: string,
      finalizedBy = owner.id,
      approved: StreamAccessRequestRecord = request
    ) =>
      notify(
        streamAccessRequestApproved,
        NotificationType.StreamAccessRequestApproved,
        to,
        { request: approved, finalizedBy }
      )

    it('are not sent without the user, who gave it or the project', async () => {
      await expectRefusal(() => send(nobody), 'target user')
      await expectRefusal(() => send(owner.id, nobody), 'finalizer')
      await expectRefusal(
        () => send(owner.id, owner.id, requestElsewhere),
        'Invalid stream'
      )
    })

    it('are not sent to who lost the access again', async () => {
      await expectRefusal(() => send(requester.id), 'role on the stream')
    })
  })
})
