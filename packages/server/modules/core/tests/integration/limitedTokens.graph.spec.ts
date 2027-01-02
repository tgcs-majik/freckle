import { Roles } from '@/modules/core/helpers/mainConstants'
import { TokenResourceIdentifierType } from '@/modules/core/graph/generated/graphql'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { ExecuteOperationOptions, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestStreams } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { gql } from 'graphql-tag'

/** Whose list it is, and its name */
type Data = Record<
  string,
  Record<string, { items: { id: string }[]; totalCount: number }>
>

describe('A token that is only for some projects @core', () => {
  const owner = buildBasicTestUser()
  const reader = buildBasicTestUser()
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const allowed = buildBasicTestProject({ isPublic: true })
  const other = buildBasicTestProject({ isPublic: true })
  let apollo: TestApolloServer
  let versionOfAllowed: string

  const onlyForAllowed = {
    context: {
      resourceAccessRules: [
        { id: allowed.id, type: TokenResourceIdentifierType.Project }
      ]
    }
  }

  before(async () => {
    await createTestUsers([owner, reader, admin])
    await createTestStreams([
      [allowed, owner],
      [other, owner]
    ])
    onlyForAllowed.context.resourceAccessRules[0].id = allowed.id
    apollo = await testApolloServer({ authUserId: owner.id })
    for (const stream of [allowed, other]) {
      const version = { id: '', objectId: '', streamId: '', authorId: '', branchId: '' }
      const { id } = await createTestCommit(version, { owner, stream })
      versionOfAllowed = versionOfAllowed ?? id
      await apollo.execute(
        gql`
          mutation ($id: String!) {
            streamFavorite(streamId: $id, favorited: true) {
              id
            }
          }
        `,
        { id: stream.id },
        { assertNoErrors: true }
      )
    }
  })

  /** What a list has, and how much it says there is */
  const read = async (
    list: (data: Data) => Data[string][string],
    query: ReturnType<typeof gql>,
    options: ExecuteOperationOptions = {}
  ) => {
    const { data } = await apollo.execute<Data, Record<string, unknown>>(
      query,
      { id: owner.id },
      { assertNoErrors: true, ...options }
    )
    const { items, totalCount } = list(data!)
    return { ids: items.map(({ id }) => id).sort(), totalCount }
  }

  it('shows only the favorites among them', async () => {
    const favorites = gql`
      query {
        activeUser {
          favoriteStreams {
            totalCount
            items {
              id
            }
          }
        }
      }
    `
    const list = (data: Data) => data.activeUser.favoriteStreams
    expect(await read(list, favorites)).to.deep.equal({
      ids: [allowed.id, other.id].sort(),
      totalCount: 2
    })
    expect(await read(list, favorites, onlyForAllowed)).to.deep.equal({
      ids: [allowed.id],
      totalCount: 1
    })
  })

  it('shows only the versions of them', async () => {
    const own = gql`
      query {
        activeUser {
          commits {
            totalCount
            items {
              id
            }
          }
        }
      }
    `
    const ofOther = gql`
      query ($id: String!) {
        otherUser(id: $id) {
          commits {
            totalCount
            items {
              id
            }
          }
        }
      }
    `
    const ofActive = (data: Data) => data.activeUser.commits
    expect(await read(ofActive, own)).to.have.property('totalCount', 2)
    const only = { ids: [versionOfAllowed], totalCount: 1 }
    expect(await read(ofActive, own, onlyForAllowed)).to.deep.equal(only)

    const byReader = { authUserId: reader.id }
    const list = (data: Data) => data.otherUser.commits
    expect(await read(list, ofOther, byReader)).to.have.property('totalCount', 2)
    expect(await read(list, ofOther, { ...byReader, ...onlyForAllowed })).to.deep.equal(
      only
    )
  })

  it('shows only them to an admin', async () => {
    const projects = gql`
      query {
        admin {
          projectList {
            totalCount
            items {
              id
            }
          }
        }
      }
    `
    const list = (data: Data) => data.admin.projectList
    const byAdmin = { authUserId: admin.id, ...onlyForAllowed }
    expect(await read(list, projects, byAdmin)).to.deep.equal({
      ids: [allowed.id],
      totalCount: 1
    })
  })
})
