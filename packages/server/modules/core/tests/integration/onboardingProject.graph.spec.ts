import { db } from '@/db/knex'
import {
  CreateOnboardingProjectDocument,
  CreateProjectCommentReplyDocument,
  GetProjectContentDocument,
  GetProjectObjectDocument,
  ProjectVisibility
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { markOnboardingBaseStreamFactory } from '@/modules/core/repositories/streams'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'
import { intersection, pick } from 'lodash-es'

describe('The first project of a user', () => {
  const author = buildBasicTestUser({ name: 'author' })
  const newcomer = buildBasicTestUser({ name: 'Ada Lovelace' })
  let apollo: TestApolloServer

  before(async () => {
    await createTestUsers([author, newcomer])
    apollo = await testApolloServer({ authUserId: newcomer.id })
  })

  const createFirst = async () => {
    const res = await apollo.execute(
      CreateOnboardingProjectDocument,
      {},
      { assertNoErrors: true }
    )
    return res.data!.projectMutations.createForOnboarding
  }
  const read = async (projectId: string, user: BasicTestUser) => {
    const res = await apollo.execute(
      GetProjectContentDocument,
      { projectId },
      { authUserId: user.id, assertNoErrors: true }
    )
    return res.data!.project
  }

  it('is empty on a server without an example', async () => {
    const project = await createFirst()
    expect(project).to.deep.include({
      name: "Ada's First Project",
      role: Roles.Stream.Owner
    })
    const { models, commentThreads, ...rest } = await read(project.id, newcomer)
    expect(rest.name).to.equal("Ada's First Project")
    expect(rest.description).to.contain('Welcome to Speckle!')
    expect(models.items).to.deep.equal([])
    expect(commentThreads.items).to.deep.equal([])
  })

  describe('on a server with an example', () => {
    const url = 'https://example.org/projects/example'
    const environment = {
      ONBOARDING_STREAM_URL: url,
      ONBOARDING_STREAM_CACHE_BUST_NUMBER: '7'
    }
    const environmentBefore = pick(process.env, Object.keys(environment))
    let example: BasicTestStream
    const repliesTo = (message: string) =>
      ['first', 'second', 'third'].map((reply) => `${reply} about ${message}`)

    before(async () => {
      Object.assign(process.env, environment)

      example = await createTestStream(
        buildBasicTestProject({ isPublic: false }),
        author
      )
      for (const name of ['house', 'garden']) {
        const model = await createTestBranch({
          branch: buildBasicTestModel({ name }),
          stream: example,
          owner: author
        })
        for (const message of [`old ${name}`, `new ${name}`]) {
          const version = await createTestCommit({
            id: '',
            objectId: '',
            streamId: example.id,
            authorId: author.id,
            branchId: model.id,
            message
          })
          const thread = await createTestComment({
            userId: author.id,
            projectId: example.id,
            modelId: model.id,
            versionId: version.id
          })
          for (const text of repliesTo(message)) {
            await apollo.execute(
              CreateProjectCommentReplyDocument,
              {
                input: {
                  projectId: example.id,
                  threadId: thread.id,
                  content: { doc: RichTextEditor.convertBasicStringToDocument(text) }
                }
              },
              { authUserId: author.id, assertNoErrors: true }
            )
          }
        }
      }
      await markOnboardingBaseStreamFactory({ db })(
        example.id,
        `${url}:::7`,
        new Date()
      )
    })

    after(() => {
      Object.keys(environment).forEach((key) => delete process.env[key])
      Object.assign(process.env, environmentBefore)
    })

    type Content = Awaited<ReturnType<typeof read>>

    /** What is in a project, with names instead of IDs */
    const contentOf = ({ models, commentThreads }: Content) => {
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
    const idsOf = ({ models, commentThreads }: Content) =>
      [...models.items, ...commentThreads.items].flatMap((item) => [
        item.id,
        ...('versions' in item ? item.versions : item.replies).items.map(({ id }) => id)
      ])

    it('is a copy of the example, with the newcomer as its owner', async () => {
      const project = await createFirst()
      expect(project.id).to.not.equal(example.id)
      expect(project).to.deep.include({
        name: "Ada's First Project",
        visibility: ProjectVisibility.Private,
        role: Roles.Stream.Owner
      })

      const source = await read(example.id, author)
      const copy = await read(project.id, newcomer)
      expect(copy.name).to.equal("Ada's First Project")

      const content = contentOf(copy)
      expect(content).to.deep.equal(contentOf(source))
      expect(content.models).to.have.length(2)
      expect(content.threads).to.have.length(4)
      for (const { about, replies } of content.threads) {
        expect(about).to.have.length(1)
        const message = about[0][0]!.split(': ')[1]
        expect(replies).to.have.members(repliesTo(message))
      }

      expect(idsOf(copy)).to.have.length(22)
      expect(intersection(idsOf(copy), idsOf(source))).to.deep.equal([])
      for (const model of copy.models.items) {
        expect(model.author!.id).to.equal(newcomer.id)
        for (const version of model.versions.items) {
          expect(version.authorUser!.id).to.equal(newcomer.id)
          const { data } = await apollo.execute(
            GetProjectObjectDocument,
            { projectId: project.id, objectId: version.referencedObject! },
            { assertNoErrors: true }
          )
          expect(data!.project.object!.id).to.equal(version.referencedObject)
        }
      }
    })
  })
})
