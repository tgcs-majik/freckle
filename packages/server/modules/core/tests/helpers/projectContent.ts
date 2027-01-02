import {
  CreateProjectCommentReplyDocument,
  GetProjectContentDocument
} from '@/modules/core/graph/generated/graphql'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import { createTestCommit, createTestObject } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'

export const repliesTo = (message: string) =>
  ['first', 'second', 'third'].map((reply) => `${reply} about ${message}`)

/**
 * A project with two models, each with an old and a new version. Every version has an
 * object with a child, and a thread with three replies
 */
export const createProjectWithContent = async (
  author: BasicTestUser,
  overrides?: Partial<BasicTestStream>
) => {
  const apollo = await testApolloServer({ authUserId: author.id })
  const project = await createTestStream(
    buildBasicTestProject({ isPublic: false, ...overrides }),
    author
  )
  const projectId = project.id

  for (const name of ['house', 'garden']) {
    const model = await createTestBranch({
      branch: buildBasicTestModel({ name }),
      stream: project,
      owner: author
    })
    for (const message of [`old ${name}`, `new ${name}`]) {
      const childId = await createTestObject({
        projectId,
        object: { name: `part of ${message}` }
      })
      const objectId = await createTestObject({
        projectId,
        object: {
          name: message,
          [`__closure`]: { [childId]: 1 },
          totalChildrenCount: 1
        }
      })
      const version = await createTestCommit({
        id: '',
        objectId,
        streamId: projectId,
        authorId: author.id,
        branchId: model.id,
        message
      })
      const thread = await createTestComment({
        userId: author.id,
        projectId,
        modelId: model.id,
        versionId: version.id
      })
      for (const text of repliesTo(message)) {
        await apollo.execute(
          CreateProjectCommentReplyDocument,
          {
            input: {
              projectId,
              threadId: thread.id,
              content: { doc: RichTextEditor.convertBasicStringToDocument(text) }
            }
          },
          { assertNoErrors: true }
        )
      }
    }
  }
  return project
}

export const readProject = async (projectId: string, user: BasicTestUser) => {
  const apollo = await testApolloServer({ authUserId: user.id })
  const res = await apollo.execute(
    GetProjectContentDocument,
    { projectId },
    { assertNoErrors: true }
  )
  return res.data!.project
}

type Content = Awaited<ReturnType<typeof readProject>>

/** What is in a project, with names instead of IDs */
export const contentOf = ({ models, commentThreads }: Content) => {
  const versionNames = new Map(
    models.items.flatMap(({ id, name, versions }) =>
      versions.items.map((v) => [`${id}@${v.id}`, `${name}: ${v.message}`])
    )
  )
  return {
    models: models.items.map(({ name, versions }) => ({
      name,
      versions: versions.items.map((v) => [v.message, v.referencedObject])
    })),
    threads: commentThreads.items.map((thread) => ({
      text: thread.rawText,
      about: thread.viewerResources.map(({ modelId, versionId, objectId }) => [
        versionNames.get(`${modelId}@${versionId}`),
        objectId
      ]),
      replies: thread.replies.items.map(({ rawText }) => rawText)
    }))
  }
}

export const idsOf = ({ models, commentThreads }: Content) =>
  [...models.items, ...commentThreads.items].flatMap((item) => [
    item.id,
    ...('versions' in item ? item.versions : item.replies).items.map(({ id }) => id)
  ])
