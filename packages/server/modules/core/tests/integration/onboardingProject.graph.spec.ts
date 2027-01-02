import { db } from '@/db/knex'
import {
  CreateOnboardingProjectDocument,
  GetProjectObjectDocument,
  ProjectVisibility
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { markOnboardingBaseStreamFactory } from '@/modules/core/repositories/streams'
import {
  contentOf,
  createProjectWithContent,
  idsOf,
  readProject,
  repliesTo
} from '@/modules/core/tests/helpers/projectContent'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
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
  it('is empty on a server without an example', async () => {
    const project = await createFirst()
    expect(project).to.deep.include({
      name: "Ada's First Project",
      role: Roles.Stream.Owner
    })
    const { models, commentThreads, ...rest } = await readProject(project.id, newcomer)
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

    before(async () => {
      Object.assign(process.env, environment)

      example = await createProjectWithContent(author)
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

    it('is a copy of the example, with the newcomer as its owner', async () => {
      const project = await createFirst()
      expect(project.id).to.not.equal(example.id)
      expect(project).to.deep.include({
        name: "Ada's First Project",
        visibility: ProjectVisibility.Private,
        role: Roles.Stream.Owner
      })

      const source = await readProject(example.id, author)
      const copy = await readProject(project.id, newcomer)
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
