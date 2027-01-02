import { DatabaseError } from '@/modules/shared/errors'
import { expect } from 'chai'
import type { Knex } from 'knex'
import knex from 'knex'

describe('Errors of a database @shared', () => {
  it('tell which database it was, but not its password', async () => {
    const db = knex({
      client: 'pg',
      connection: {
        connectionString: 'postgres://someone:secret@db.example.org:5433/data'
      },
      pool: { min: 0, max: 1 }
    })
    try {
      const error = new DatabaseError('Broken', db, { info: { extra: 'kept' } })

      expect(error.info()).to.include({
        extra: 'kept',
        databaseHost: 'db.example.org',
        databasePort: '5433',
        databaseUser: 'someone',
        databaseOrConnectionPoolName: 'data',
        databasePoolConnectionsUsed: 0,
        databasePoolConnectionsPendingAcquires: 0
      })
      expect(JSON.stringify(error.info())).to.not.include('secret')
    } finally {
      await db.destroy()
    }
  })

  it('can be made without knowing the database', () => {
    const unknown = { client: {} } as Knex
    for (const db of [undefined, unknown]) {
      const error = new DatabaseError('Broken', db)
      expect(error.message).to.equal('Broken')
      expect(error.info()).to.not.have.property('databaseHost')
    }
  })
})
