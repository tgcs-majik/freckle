import { Roles } from '@/modules/core/helpers/mainConstants'
import { Branches, Streams } from '@/modules/core/dbSchema'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { encodeCursor } from '@/modules/shared/helpers/dbHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestStreams } from '@/test/speckle-helpers/streamHelper'
import { beforeEachContext } from '@/test/hooks'
import { expect } from 'chai'
import { gql } from 'graphql-tag'
import { times } from 'lodash-es'

/** Whose list it is, and its name */
type Data = Record<string, Record<string, Page>>
type Page = { totalCount: number; cursor: string | null; items: { name: string }[] }

describe('Lists that have pages @core', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const projects = ['b', 'd', 'a', 'c'].map((name) => buildBasicTestProject({ name }))
  const project = projects[0]
  const models = ['house', 'garden', 'road']
  let apollo: TestApolloServer

  /** A later time for a higher number */
  const at = (n: number) => new Date(Date.UTC(2026, 0, 1 + n))

  before(async () => {
    await beforeEachContext()
    await createTestUsers([admin])
    await createTestStreams(projects.map((project) => [project, admin]))
    for (const [i, { id }] of projects.entries())
      await Streams.knex()
        .where({ id })
        .update({ createdAt: at(i), updatedAt: at(10 - i) })
    for (const [i, name] of ['main', ...models].entries()) {
      if (i)
        await createTestBranch({
          branch: buildBasicTestModel({ name }),
          stream: project,
          owner: admin
        })
      // the oldest was changed last
      await Branches.knex()
        .where({ streamId: project.id, name })
        .update({ createdAt: at(i), updatedAt: at(10 - i) })
    }
    apollo = await testApolloServer({ authUserId: admin.id })
  })

  /** The names on all pages, one after the other */
  const names = async (
    query: ReturnType<typeof gql>,
    list: (data: Data) => Page,
    variables: Record<string, unknown> = {}
  ) => {
    const found: string[] = []
    let cursor: string | null = null
    let page: Page
    do {
      const { data } = await apollo.execute<Data, Record<string, unknown>>(
        query,
        { limit: 1, ...variables, cursor },
        { assertNoErrors: true }
      )
      page = list(data!)
      expect(page.totalCount).to.equal(4)
      found.push(...page.items.map(({ name }) => name))
      cursor = page.cursor
    } while (cursor && page.items.length && found.length < 9)
    return found
  }

  it('show every model once, in the older API', async () => {
    const query = gql`
      query ($id: String!, $limit: Int!, $cursor: String) {
        stream(id: $id) {
          branches(limit: $limit, cursor: $cursor) {
            totalCount
            cursor
            items {
              name
            }
          }
        }
      }
    `
    const list = (data: Data) => data.stream.branches
    for (const limit of times(4, (i) => i + 1))
      expect(await names(query, list, { id: project.id, limit })).to.deep.equal([
        'main',
        ...models
      ])
  })

  const projectList = gql`
    query ($orderBy: String, $limit: Int!, $cursor: String) {
      admin {
        projectList(orderBy: $orderBy, limit: $limit, cursor: $cursor) {
          totalCount
          cursor
          items {
            name
          }
        }
      }
    }
  `
  const ofAdmin = (data: Data) => data.admin.projectList

  it('show every project to an admin once', async () => {
    const show = async (orderBy?: string) =>
      await names(projectList, ofAdmin, { orderBy })
    expect(await show()).to.deep.equal(['b', 'd', 'a', 'c'])
    expect(await show('createdAt,desc')).to.deep.equal(['c', 'a', 'd', 'b'])
    expect(await show('createdAt,DESC')).to.deep.equal(['c', 'a', 'd', 'b'])
    expect(await show('createdAt,asc')).to.deep.equal(['b', 'd', 'a', 'c'])
    expect(await show('createdAt')).to.deep.equal(['b', 'd', 'a', 'c'])
  })

  it('show projects to an admin in the order of their names', async () => {
    for (const limit of [1, 3]) {
      const show = async (orderBy: string) =>
        await names(projectList, ofAdmin, { orderBy, limit })
      expect(await show('name,asc')).to.deep.equal(['a', 'b', 'c', 'd'])
      expect(await show('name,desc')).to.deep.equal(['d', 'c', 'b', 'a'])
    }
  })

  it('say when they cannot be ordered like that', async () => {
    // the second can be empty, and a page cannot start after nothing
    for (const column of ['password', 'description']) {
      const orderBy = `${column},desc`
      const { errors } = await apollo.execute(projectList, { orderBy, limit: 1 })
      expect(errors).to.have.length(1)
      expect(errors![0].message).to.equal(`Projects cannot be ordered by ${column}`)
      expect(errors![0].extensions?.code).to.equal('USER_INPUT_ERROR')
    }
  })

  it('start again with a cursor that is not theirs', async () => {
    for (const cursor of ['2026-01-01', { updatedAt: null, id: 'a' }, { id: 'a' }]) {
      const { data } = await apollo.execute<Data, Record<string, unknown>>(
        projectList,
        { cursor: encodeCursor(JSON.stringify(cursor)), limit: 1 },
        { assertNoErrors: true }
      )
      expect(ofAdmin(data!).items).to.deep.equal([{ name: 'b' }])
    }
  })

  it('end', async () => {
    const empty = await apollo.execute<Data, Record<string, unknown>>(
      projectList,
      { cursor: encodeCursor(JSON.stringify({ updatedAt: at(0), id: '' })), limit: 9 },
      { assertNoErrors: true }
    )
    expect(ofAdmin(empty.data!)).to.deep.equal({
      totalCount: 4,
      cursor: null,
      items: []
    })
  })
})
