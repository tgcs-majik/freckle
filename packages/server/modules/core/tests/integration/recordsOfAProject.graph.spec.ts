import { db } from '@/db/knex'
import {
  ArchiveProjectCommentDocument,
  CreateProjectCommentReplyDocument,
  DeleteProjectVersionsDocument,
  EditProjectCommentDocument,
  GetModelVersionDocument,
  GetProjectCommentDocument,
  GetProjectFileUploadDocument,
  GetProjectModelDocument,
  GetProjectWebhookDocument,
  MoveProjectVersionsDocument,
  UpdateProjectVersionDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { createFileUploadJob } from '@/modules/fileuploads/tests/helpers/creation'
import { createWebhookConfigFactory } from '@/modules/webhooks/repositories/webhooks'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { ExecuteOperationResponse, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import {
  addToStream,
  createTestStream,
  leaveStream
} from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'

/**
 * The project in a request decides what the user may do. So a record that is not in
 * that project must not be found, even by somebody who made it.
 */
describe('Records of a project', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  /** Made a version and a comment, then left the project */
  const author = buildBasicTestUser({ name: 'author' })
  let apollo: TestApolloServer
  let project: BasicTestStream
  let model: BasicTestBranch
  /** A project of the author */
  let otherProject: BasicTestStream
  const ids = { version: '', comment: '', webhook: '', file: '' }

  const content = { doc: RichTextEditor.convertBasicStringToDocument('another') }

  before(async () => {
    await createTestUsers([owner, author])
    apollo = await testApolloServer({ authUserId: owner.id })
  })

  beforeEach(async () => {
    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    otherProject = await createTestStream(buildBasicTestProject(), author)
    await addToStream(project, author, Roles.Stream.Contributor)

    model = await createTestBranch({
      branch: buildBasicTestModel({ name: 'model' }),
      stream: project,
      owner
    })
    const version = await createTestCommit({
      id: '',
      objectId: '',
      streamId: project.id,
      authorId: author.id,
      branchId: model.id
    })
    ids.version = version.id
    const comment = await createTestComment({
      userId: author.id,
      projectId: project.id,
      modelId: model.id,
      versionId: version.id
    })
    ids.comment = comment.id
    ids.file = (
      await createFileUploadJob({ projectId: project.id, userId: owner.id })
    ).id
    ids.webhook = await createWebhookConfigFactory({ db })({
      id: version.id,
      streamId: project.id,
      url: 'http://127.0.0.1/hook',
      description: 'hook',
      secret: 'secret',
      enabled: false,
      triggers: ['commit_create']
    })

    await leaveStream(project, author)
  })

  const as = (user: BasicTestUser) => ({ authUserId: user.id })

  describe('are read only through it:', () => {
    const reads: {
      what: string
      /** The ID of what was found */
      read: (projectId: string, user: BasicTestUser) => Promise<string | undefined>
      id: () => string
    }[] = [
      {
        what: 'a model',
        read: async (projectId, user) => {
          const variables = { projectId, modelId: model.id }
          const res = await apollo.execute(GetProjectModelDocument, variables, as(user))
          return res.data?.project.model.id
        },
        id: () => model.id
      },
      {
        what: 'a version',
        read: async (projectId, user) => {
          const variables = { projectId, modelId: model.id, versionId: ids.version }
          const res = await apollo.execute(GetModelVersionDocument, variables, as(user))
          return res.data?.project.model.version.id
        },
        id: () => ids.version
      },
      {
        what: 'a comment',
        read: async (projectId, user) => {
          const variables = { projectId, commentId: ids.comment }
          const res = await apollo.execute(
            GetProjectCommentDocument,
            variables,
            as(user)
          )
          return res.data?.project.comment?.id
        },
        id: () => ids.comment
      },
      {
        what: 'a webhook',
        read: async (projectId, user) => {
          const variables = { projectId, webhookId: ids.webhook }
          const res = await apollo.execute(
            GetProjectWebhookDocument,
            variables,
            as(user)
          )
          const { items, totalCount } = res.data!.project.webhooks
          expect(totalCount).to.equal(items.length)
          return items[0]?.id
        },
        id: () => ids.webhook
      },
      {
        what: 'an uploaded file',
        read: async (projectId, user) => {
          const variables = { projectId, fileId: ids.file }
          const res = await apollo.execute(
            GetProjectFileUploadDocument,
            variables,
            as(user)
          )
          return res.data?.stream?.fileUpload?.id
        },
        id: () => ids.file
      }
    ]
    reads.forEach(({ what, read, id }) => {
      it(what, async () => {
        expect(await read(project.id, owner)).to.equal(id())
        expect(await read(otherProject.id, author)).to.be.undefined
      })
    })
  })

  describe('are changed only through it:', () => {
    const getState = async () => {
      const [version, comment] = await Promise.all([
        apollo.execute(
          GetModelVersionDocument,
          { projectId: project.id, modelId: model.id, versionId: ids.version },
          { assertNoErrors: true }
        ),
        apollo.execute(
          GetProjectCommentDocument,
          { projectId: project.id, commentId: ids.comment },
          { assertNoErrors: true }
        )
      ])
      return [version.data, comment.data]
    }

    const changes: {
      what: string
      change: (
        projectId: string,
        user: BasicTestUser
      ) => Promise<ExecuteOperationResponse<Record<string, unknown>>>
      /** Who made the record may always change it, other changes are for the owner too */
      byOwner: boolean
      error: string
    }[] = [
      {
        what: 'the message of a version',
        change: async (projectId, user) =>
          await apollo.execute(
            UpdateProjectVersionDocument,
            { input: { projectId, versionId: ids.version, message: 'another' } },
            as(user)
          ),
        byOwner: true,
        error: 'Version not found'
      },
      {
        what: 'the model of a version',
        change: async (projectId, user) =>
          await apollo.execute(
            MoveProjectVersionsDocument,
            {
              input: {
                projectId,
                versionIds: [ids.version],
                targetModelName: 'another'
              }
            },
            as(user)
          ),
        byOwner: true,
        error: 'Version not found'
      },
      {
        what: 'a version that is deleted',
        change: async (projectId, user) =>
          await apollo.execute(
            DeleteProjectVersionsDocument,
            { input: { projectId, versionIds: [ids.version] } },
            as(user)
          ),
        byOwner: true,
        error: 'Version not found'
      },
      {
        what: 'the text of a comment',
        change: async (projectId, user) =>
          await apollo.execute(
            EditProjectCommentDocument,
            { input: { projectId, commentId: ids.comment, content } },
            as(user)
          ),
        byOwner: false,
        error: 'Comment not found'
      },
      {
        what: 'a comment that is archived',
        change: async (projectId, user) =>
          await apollo.execute(
            ArchiveProjectCommentDocument,
            { input: { projectId, commentId: ids.comment, archived: true } },
            as(user)
          ),
        byOwner: true,
        error: 'Comment not found'
      },
      {
        what: 'a thread that gets a reply',
        change: async (projectId, user) =>
          await apollo.execute(
            CreateProjectCommentReplyDocument,
            { input: { projectId, threadId: ids.comment, content } },
            as(user)
          ),
        byOwner: true,
        error: 'nonexistant thread'
      }
    ]
    changes.forEach(({ what, change, byOwner, error }) => {
      it(what, async () => {
        const before = await getState()
        expect(await change(otherProject.id, author)).to.haveGraphQLErrors(error)
        expect(await getState()).to.deep.equal(before)

        if (!byOwner) await addToStream(project, author, Roles.Stream.Contributor)
        const res = await change(project.id, byOwner ? owner : author)
        expect(res).to.not.haveGraphQLErrors()
      })
    })
  })
})
