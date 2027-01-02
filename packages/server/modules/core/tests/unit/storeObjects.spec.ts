import { ObjectHandlingError } from '@/modules/core/errors/object'
import {
  createObjectFactory,
  createObjectsFactory
} from '@/modules/core/services/objects/management'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'
import { range } from 'lodash-es'

describe('Storing objects @core', () => {
  let env: NodeJS.ProcessEnv
  const hash = (number: number) => `${number}`.padStart(32, '0')

  /** Stores objects, and returns the ids of each write to the database */
  const store = async (objects: Record<string, unknown>[]) => {
    const writes: string[][] = []
    const ids = await createObjectsFactory({
      storeObjectsIfNotFoundFactory: async (batch) => {
        writes.push(batch.map(({ id }) => id))
      }
    })({ streamId: 'project', objects })
    return { ids, writes }
  }

  beforeEach(() => {
    env = process.env
    process.env = { ...env }
    delete process.env.MAX_BATCH_SIZE
  })

  afterEach(() => {
    process.env = env
  })

  it('names an object by its hash, whatever its id is', async () => {
    const { ids } = await store([
      { id: hash(1), hash: hash(2) },
      { id: hash(3) },
      { name: 'wall' }
    ])
    expect(ids.slice(0, 2)).to.deep.equal([hash(2), hash(3)])
    expect(ids[2]).to.match(/^[0-9a-f]{32}$/)
  })

  it('refuses an id that is no hash, and an object that is too large', async () => {
    process.env.MAX_OBJECT_SIZE_MB = '1'
    const create = (object: Record<string, unknown>) =>
      createObjectFactory({ storeSingleObjectIfNotFoundFactory: async () => {} })({
        streamId: 'project',
        object
      })

    expect(await create({ id: hash(1), text: 'a'.repeat(900_000) })).to.equal(hash(1))
    for (const [object, message] of [
      [{ id: 'short' }, 'Invalid object ID'],
      [{ id: hash(1), text: 'a'.repeat(1_100_000) }, 'Object too large']
    ] as const) {
      const error = await expectToThrow(() => create(object))
      expect(error).to.be.instanceOf(ObjectHandlingError)
      expect(error.message).to.include(message)
    }
  })

  it('writes many objects in parts', async () => {
    const objects = range(5).map((number) => ({ id: hash(number) }))
    const ids = objects.map(({ id }) => id)
    expect(await store(objects)).to.deep.equal({ ids, writes: [ids] })

    process.env.MAX_BATCH_SIZE = '2'
    expect(await store(objects)).to.deep.equal({
      ids,
      writes: [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]
    })
  })
})
