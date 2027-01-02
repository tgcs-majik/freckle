import { db } from '@/db/knex'
import {
  getObjectChildrenFactory,
  getObjectChildrenQueryFactory,
  storeObjectsIfNotFoundFactory
} from '@/modules/core/repositories/objects'
import { encodeCursor } from '@/modules/shared/helpers/dbHelper'
import { createObjectsFactory } from '@/modules/core/services/objects/management'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { beforeEachContext } from '@/test/hooks'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { get, groupBy, mapValues } from 'lodash-es'

type QueryParams = Parameters<ReturnType<typeof getObjectChildrenQueryFactory>>[0]

describe('Children of an object @core-objects', () => {
  const getChildren = getObjectChildrenFactory({ db })
  const queryChildren = getObjectChildrenQueryFactory({ db })

  const names = ['b', 'a', 'a "b"', 'a', '漢字', 'é', 'a c', 'c', 'a']
  const children = names.map((name, i) => ({
    name,
    // not all have it, and for some it is empty
    ...(i % 3 ? { level: i % 3 === 1 ? null : `${i}` } : {}),
    size: i % 4,
    hidden: i % 2 === 0,
    nested: { list: [i, i + 1] }
  }))

  // Without a value is the highest
  const ascending: Record<string, unknown[]> = {
    name: ['a', 'a', 'a', 'a "b"', 'a c', 'b', 'c', 'é', '漢字'],
    size: [0, 0, 0, 1, 1, 2, 2, 3, 3],
    hidden: [false, false, false, false, true, true, true, true, true],
    level: ['2', '5', '8', null, null, null, null, null, null]
  }
  const valuesInOrder = mapValues(ascending, (asc) => ({
    asc,
    desc: [...asc].reverse()
  }))

  let of: { streamId: string; objectId: string }
  let ids: string[]

  before(async () => {
    await beforeEachContext()
    const user = await createTestUser(buildBasicTestUser())
    const project = await createTestStream(buildBasicTestProject(), user)
    const another = await createTestStream(buildBasicTestProject(), user)
    const create = createObjectsFactory({
      storeObjectsIfNotFoundFactory: storeObjectsIfNotFoundFactory({ db })
    })
    ids = await create({ streamId: project.id, objects: children })
    const [objectId] = await create({
      streamId: project.id,
      objects: [
        { __closure: Object.fromEntries(ids.map((id, i) => [id, i < 2 ? 5 : 1])) }
      ]
    })
    // an object with the same id, that says something else
    await create({
      streamId: another.id,
      objects: [{ id: objectId, __closure: { [ids[0]]: 1, [ids[1]]: 2 ** 31 } }]
    })
    of = { streamId: project.id, objectId }
    ids.sort()
  })

  /** The objects of all pages */
  const all = async (params: Partial<QueryParams>) => {
    const found: { id: string; data: unknown }[] = []
    let cursor: string | null | undefined
    do {
      const page = await queryChildren({ ...of, limit: 2, ...params, cursor })
      expect(page.totalCount).to.equal(names.length)
      found.push(...(page.objects as unknown as typeof found))
      cursor = page.cursor
    } while (cursor && found.length <= names.length)
    return found
  }

  for (const select of [undefined, ['name']])
    for (const direction of ['asc', 'desc'] as const)
      for (const field of ['id', 'name', 'size', 'hidden', 'level'])
        it(`come once each, ordered by ${field} ${direction}, with ${
          select ?? 'all'
        }`, async () => {
          const orderBy = { field, direction } as QueryParams['orderBy']
          const found = await all({ orderBy, select: select && [...select] })

          expect(found.map(({ id }) => id).sort()).to.deep.equal(ids)
          if (field === 'id') {
            const inOrder = direction === 'asc' ? ids : [...ids].reverse()
            expect(found.map(({ id }) => id)).to.deep.equal(inOrder)
            return
          }

          const values = found.map(({ data }) => (get(data, field) as unknown) ?? null)
          expect(values).to.deep.equal(valuesInOrder[field][direction])
          for (const sameValue of Object.values(groupBy(found, 'data.' + field))) {
            const idsOfValue = sameValue.map(({ id }) => id)
            expect(idsOfValue).to.deep.equal([...idsOfValue].sort())
          }
        })

  it('have only what was asked for', async () => {
    const select = ['name', 'nested.list[1]']
    const { objects } = await getChildren({ ...of, select })
    const found = objects as unknown as { data: { name: string } }[]
    expect(found.find(({ data }) => data.name === 'é')?.data).to.deep.equal({
      name: 'é',
      nested: { list: [undefined, 6] }
    })
  })

  it('come from no deeper than asked for', async () => {
    expect((await getChildren({ ...of, depth: 2 })).objects).to.have.length(7)
    expect((await getChildren(of)).objects).to.have.length(9)
    expect((await queryChildren({ ...of, depth: 2 })).totalCount).to.equal(7)
  })

  it('are none after the last', async () => {
    const { objects, cursor } = await getChildren({ ...of, cursor: 'z' })
    expect(objects).to.be.empty
    expect(cursor).to.be.null
  })

  it('are found by text, number and yes or no', async () => {
    const find = async (query: QueryParams['query']) => {
      const { objects } = await queryChildren({ ...of, query, select: ['name'] })
      return (objects as unknown as { data: { name: string } }[]).map(
        ({ data }) => data.name
      )
    }
    const where = (field: string, operator: string, value: unknown, verb?: string) =>
      ({ field, operator, value, verb } as NonNullable<QueryParams['query']>[0])

    expect(await find([where('name', '=', 'a')])).to.deep.equal(['a', 'a', 'a'])
    expect(await find([where('level', '=', undefined)])).to.have.length(3)
    expect(await find([where('name', '=', 'a "b"')])).to.deep.equal(['a "b"'])
    expect(
      await find([where('hidden', '=', false), where('size', '>', 1)])
    ).to.have.members(['a', 'c'])
    expect(
      await find([where('name', '=', 'b'), where('name', '=', 'é', 'or')])
    ).to.have.members(['b', 'é'])
  })

  it('cannot be asked for with a made up comparison', async () => {
    const query = [{ field: 'size', operator: 'is', value: 1 }] as QueryParams['query']
    const ofQuery = await expectToThrow(() => queryChildren({ ...of, query }))
    expect(ofQuery.message).to.equal('Invalid operator for query')
  })

  it('start again with a cursor that is not one', async () => {
    const first = await queryChildren({ ...of, limit: 2 })
    for (const cursor of ['what', encodeCursor('null'), encodeCursor('{}')])
      expect(await queryChildren({ ...of, limit: 2, cursor })).to.deep.equal(first)
  })
})
