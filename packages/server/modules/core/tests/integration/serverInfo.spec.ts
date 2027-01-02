import { db } from '@/db/knex'
import {
  getServerInfoFactory,
  updateServerInfoFactory
} from '@/modules/core/repositories/server'
import { expect } from 'chai'

const MOVED = ['MIGRATION_SERVER_MOVED_FROM', 'MIGRATION_SERVER_MOVED_TO'] as const

describe('Information about the server @core', () => {
  const before = MOVED.map((name) => process.env[name])
  const setMoved = (values: (string | undefined)[]) =>
    MOVED.forEach((name, i) => {
      if (values[i] === undefined) delete process.env[name]
      else process.env[name] = values[i]
    })

  afterEach(() => setMoved(before))

  it('tells where the server moved from and to', async () => {
    const migration = async (from?: string, to?: string) => {
      setMoved([from, to])
      return (await getServerInfoFactory({ db })()).migration
    }
    const old = 'https://old.example.org/'
    const current = 'https://new.example.org/'

    expect(await migration()).to.be.undefined
    expect(await migration(old)).to.deep.equal({ movedFrom: old, movedTo: undefined })
    expect(await migration(undefined, current)).to.deep.equal({
      movedFrom: undefined,
      movedTo: current
    })
  })

  it('can be saved even if there is none yet', async () => {
    const trx = await db.transaction()
    try {
      await trx('server_config').delete()
      const save = updateServerInfoFactory({ db: trx })
      const info = {
        company: 'Company',
        description: 'Description',
        adminContact: 'admin@example.org',
        termsOfService: 'Terms',
        inviteOnly: true,
        guestModeEnabled: true
      }

      for (const name of ['First', 'Second']) {
        await save({ ...info, name })
        expect(await getServerInfoFactory({ db: trx })()).to.include({
          ...info,
          name,
          completed: true
        })
      }
      expect(await trx('server_config')).to.have.length(1)
    } finally {
      await trx.rollback()
    }
  })
})
