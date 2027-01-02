import { db } from '@/db/knex'
import { buildRequestLoaders } from '@/modules/core/loaders'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { expect } from 'chai'

describe('The loaders of a request @core', () => {
  // the same database, but the server cannot know that
  const other = db.withUserParams({})

  it('know a user until they are cleared, for each database', async () => {
    const { id } = await createTestUser(buildBasicTestUser({ name: 'Ann' }))
    const loaders = await buildRequestLoaders({ auth: false })
    const names = () =>
      Promise.all(
        [loaders, loaders.forRegion({ db }), loaders.forRegion({ db: other })].map(
          async ({ users }) => (await users.getUser.load(id))?.name
        )
      )

    expect(await names()).to.deep.equal(['Ann', 'Ann', 'Ann'])
    await db('users').where({ id }).update({ name: 'Bob' })
    expect(await names()).to.deep.equal(['Ann', 'Ann', 'Ann'])

    loaders.clearAll()
    expect(await names()).to.deep.equal(['Bob', 'Bob', 'Bob'])
  })

  it('are made once for each database', async () => {
    const loaders = await buildRequestLoaders({ auth: false })

    const ofOther = loaders.forRegion({ db: other })
    expect(loaders.forRegion({ db: other })).to.equal(ofOther)
    const databases: unknown[] = []
    loaders.forEachCachedRegion(({ db }) => databases.push(db))
    expect(databases).to.have.members([db, other])
  })

  it('can be looked at like any other loader', async () => {
    const { users } = await buildRequestLoaders({ auth: false })
    expect(users.getUser.name).to.equal(null)
  })
})
