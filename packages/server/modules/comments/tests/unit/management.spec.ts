import type { ExtendedComment } from '@/modules/comments/domain/types'
import {
  archiveCommentAndNotifyFactory,
  createCommentReplyAndNotifyFactory,
  createCommentThreadAndNotifyFactory,
  editCommentAndNotifyFactory
} from '@/modules/comments/services/management'
import { expectToThrow } from '@/test/assertionHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'

describe('Comments that cannot be saved @comments', () => {
  const comment = {
    id: 'comment',
    streamId: 'project',
    authorId: 'author',
    resources: [{ resourceId: 'object', resourceType: 'object' }]
  } as ExtendedComment
  const content = { doc: RichTextEditor.convertBasicStringToDocument('text') }
  const broken = async () => {
    throw new Error('The database is gone')
  }
  const never = async () => {
    throw new Error('This must not be used')
  }
  const validateInputAttachments = async () => {}

  const expectError = async (
    run: () => Promise<unknown>,
    message: string,
    cause?: string
  ) => {
    const error = await expectToThrow(run)
    expect(error.message).to.include(message)
    if (cause) expect(error.message).to.include(cause)
  }

  it('report why a thread or a reply was not added, and tell nobody about it', async () => {
    const createThread = createCommentThreadAndNotifyFactory({
      getViewerResourceItemsUngrouped: async () => [{ objectId: 'object' }],
      validateInputAttachments,
      insertComments: broken,
      insertCommentLinks: never,
      markCommentViewed: never,
      emitEvent: never
    })
    await expectError(
      () =>
        createThread(
          { projectId: 'project', resourceIdString: 'object', content },
          'author'
        ),
      'Comment creation failed',
      'The database is gone'
    )

    const createReply = createCommentReplyAndNotifyFactory({
      getComment: async () => comment,
      validateInputAttachments,
      insertComments: async () => [comment],
      insertCommentLinks: broken,
      markCommentUpdated: never,
      emitEvent: never,
      getViewerResourcesForComment: never
    })
    await expectError(
      () =>
        createReply({ projectId: 'project', threadId: 'comment', content }, 'author'),
      'Reply creation failed',
      'The database is gone'
    )
  })

  it('are only changed by their author, if they exist', async () => {
    const edit = (found: ExtendedComment | undefined, userId: string) =>
      editCommentAndNotifyFactory({
        getComment: async () => found,
        validateInputAttachments,
        updateComment: never,
        emitEvent: never
      })({ projectId: 'project', commentId: 'comment', content }, userId)

    await expectError(() => edit(undefined, 'author'), 'nonexistant comment')
    await expectError(
      () => edit(comment, 'another'),
      "You cannot edit someone else's comments"
    )
  })

  it('are only archived if they and their project exist', async () => {
    const archive = (found: ExtendedComment | undefined) =>
      archiveCommentAndNotifyFactory({
        getComment: async () => found,
        getStream: async () => undefined,
        updateComment: never,
        emitEvent: never,
        getViewerResourcesForComment: never
      })('comment', 'author')

    await expectError(() => archive(undefined), "Specified comment doesn't exist")
    await expectError(
      () => archive(comment),
      'You do not have permissions to archive this comment'
    )
  })
})
