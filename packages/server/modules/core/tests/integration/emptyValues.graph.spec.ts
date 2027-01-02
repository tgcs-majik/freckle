import { db } from '@/db/knex'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { getServerOrigin } from '@/modules/shared/helpers/envHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { ExecuteOperationOptions, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestCommit, createTestObject } from '@/test/speckle-helpers/commitHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { gql } from 'graphql-tag'

describe('What the API answers when something is missing @core', () => {
  const owner = buildBasicTestUser()
  const stranger = buildBasicTestUser()
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const project = buildBasicTestProject({ isPublic: true })
  const model = buildBasicTestModel({ name: 'house' })
  let apollo: TestApolloServer

  before(async () => {
    await createTestUsers([owner, stranger, admin])
    apollo = await testApolloServer({ authUserId: owner.id })
    await createTestStream(project, owner)
    await createTestBranch({ branch: model, stream: project, owner })
  })

  const ask = async (
    query: ReturnType<typeof gql>,
    variables: Record<string, unknown> = {},
    options: ExecuteOperationOptions = {}
  ) =>
    await apollo.execute<Record<string, never>, Record<string, unknown>>(
      query,
      variables,
      options
    )

  const readVersion = gql`
    query ($projectId: String!, $versionId: String!) {
      project(id: $projectId) {
        version(id: $versionId) {
          authorUser {
            id
          }
          sourceApplication
          message
          previewUrl
          model {
            id
          }
        }
      }
      stream(id: $projectId) {
        commit(id: $versionId) {
          authorId
          authorName
          authorAvatar
          streamId
          streamName
        }
      }
    }
  `

  it('has a version with nothing but an object', async () => {
    const objectId = await createTestObject({ projectId: project.id })
    const input = { projectId: project.id, modelId: model.id, objectId }
    const created = await ask(
      gql`
        mutation ($input: CreateVersionInput!) {
          versionMutations {
            create(input: $input) {
              id
            }
          }
        }
      `,
      { input }
    )
    expect(created).to.not.haveGraphQLErrors()
    const { id: versionId } = (
      created.data as unknown as { versionMutations: { create: { id: string } } }
    ).versionMutations.create

    // as when the account of the author is deleted
    await db('commits').where({ id: versionId }).update({ author: null })
    const read = await ask(readVersion, { projectId: project.id, versionId })
    expect(read).to.not.haveGraphQLErrors()
    expect(read.data).to.deep.equal({
      project: {
        version: {
          authorUser: null,
          sourceApplication: null,
          message: null,
          previewUrl: `${getServerOrigin()}/preview/${project.id}/commits/${versionId}`,
          model: { id: model.id }
        }
      },
      stream: {
        commit: {
          authorId: null,
          authorName: null,
          authorAvatar: null,
          streamId: project.id,
          streamName: project.name
        }
      }
    })
  })

  it('has one name for every version of an app', async () => {
    const sourceOf = async (sourceApplication: string) => {
      const { id } = await createTestCommit(
        {
          id: '',
          objectId: '',
          streamId: project.id,
          authorId: owner.id,
          branchId: model.id
        },
        { owner, stream: project }
      )
      await db('commits').where({ id }).update({ sourceApplication })
      const { data } = await ask(readVersion, {
        projectId: project.id,
        versionId: id
      })
      return (
        data as unknown as { project: { version: { sourceApplication: string } } }
      ).project.version.sourceApplication
    }
    expect(await sourceOf('Revit2024')).to.equal('revit')
    expect(await sourceOf('My own app')).to.equal('My own app')
  })

  it('has no version or model that does not exist', async () => {
    const version = await ask(readVersion, {
      projectId: project.id,
      versionId: 'nothing'
    })
    expect(version).to.haveGraphQLErrors('Version not found')
  })

  it('has no model for a stranger', async () => {
    const res = await ask(
      gql`
        mutation ($branch: BranchCreateInput!) {
          branchCreate(branch: $branch)
        }
      `,
      { branch: { streamId: project.id, name: 'mine' } },
      { authUserId: stranger.id }
    )
    expect(res).to.haveGraphQLErrors({ code: 'FORBIDDEN' })
  })

  it('has the author of a model only with an account', async () => {
    const query = gql`
      query ($projectId: String!, $name: String!) {
        stream(id: $projectId) {
          branch(name: $name) {
            author {
              id
            }
          }
        }
      }
    `
    const variables = { projectId: project.id, name: model.name }
    const answer = (author: object | null) => ({ stream: { branch: { author } } })
    expect((await ask(query, variables)).data).to.deep.equal(answer({ id: owner.id }))
    const anonymous = await (await testApolloServer()).execute(query, variables)
    expect(anonymous.data).to.deep.equal(answer(null))
  })

  it('has nobody without an id', async () => {
    const res = await ask(
      gql`
        {
          otherUser(id: "") {
            id
          }
        }
      `
    )
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data).to.deep.equal({ otherUser: null })
  })

  it('has an end of the introduction without answers', async () => {
    const finish = gql`
      mutation ($input: OnboardingCompletionInput) {
        activeUserMutations {
          finishOnboarding(input: $input)
        }
      }
    `
    for (const input of [undefined, {}, { role: 'engineer', plans: ['viewer'] }]) {
      const res = await ask(finish, { input })
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data).to.deep.equal({
        activeUserMutations: { finishOnboarding: true }
      })
    }
  })

  it('has nothing to delete in a list of nothing', async () => {
    const res = await ask(
      gql`
        mutation {
          streamsDelete(ids: [])
        }
      `,
      {},
      { authUserId: admin.id }
    )
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data).to.deep.equal({ streamsDelete: true })
  })
})
