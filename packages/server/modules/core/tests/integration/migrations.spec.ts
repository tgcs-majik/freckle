import { db } from '@/db/knex'
import { migrateDbToLatest } from '@/db/migrations'
import configs from '@/knexfile'
import roles from '@/modules/core/roles'
import { DatabaseError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import cryptoRandomString from 'crypto-random-string'
import { expect } from 'chai'
import knex from 'knex'
import type { Knex } from 'knex'

/** A new database with the settings of the server */
const createDatabase = async () => {
  const name = `migrations_${cryptoRandomString({ length: 10 })}`
  const { connectionString } = configs.test.connection as Knex.PgConnectionConfig
  const address = new URL(connectionString!)
  address.pathname = name

  await db.raw('create database ??', [name])
  const own = knex({
    ...configs.test,
    connection: { connectionString: address.toString() }
  })
  const remove = async () => {
    await own.destroy()
    await db.raw('drop database ??', [name])
  }
  return { own, remove }
}

const valuesOf = (rows: Record<string, unknown>[], ...columns: string[]) =>
  rows.map((row) => columns.map((column) => row[column]))

describe('The migrations of the database @core', () => {
  let own: Knex
  let remove: () => Promise<void>

  beforeEach(async () => {
    ;({ own, remove } = await createDatabase())
  })

  afterEach(async () => {
    await remove()
  })

  /** What the database looks like, without what belongs to the migrations themselves */
  const describeDatabase = async () => {
    const { rows } = await own.raw<{ rows: { item: string }[] }>(`
      select concat_ws(' ', table_name, column_name, data_type, udt_name,
        character_maximum_length, datetime_precision, is_nullable, column_default) as item
      from information_schema.columns
      where table_schema = 'public' and table_name not like 'knex_%'
      union all
      select indexdef from pg_indexes
      where schemaname = 'public' and tablename not like 'knex_%'
      union all
      select concat_ws(' ', conrelid::regclass, conname, pg_get_constraintdef(oid))
      from pg_constraint
      where connamespace = 'public'::regnamespace and conname not like 'knex_%'
      order by item
    `)
    return rows.map(({ item }) => item)
  }

  it('can all be undone and done again', async () => {
    await migrateDbToLatest({ db: own, region: 'main' })
    const latest = await describeDatabase()
    expect(latest.join('\n')).to.include('streams')

    await own.migrate.rollback(undefined, true)
    expect(await describeDatabase()).to.deep.equal([])

    await migrateDbToLatest({ db: own, region: 'main' })
    expect(await describeDatabase()).to.deep.equal(latest)
  })

  it('tell for which region they failed', async () => {
    await own.schema.createTable('users', (table) => table.increments())

    const error = await expectToThrow(() =>
      migrateDbToLatest({ db: own, region: 'moon' })
    )

    expect(error).to.be.instanceOf(DatabaseError)
    expect((error as DatabaseError).info()).to.include({ region: 'moon' })
  })

  describe('that move data', () => {
    /** Runs every migration before this one, adds the rows, and then runs it */
    const runWith = async (
      migration: string,
      rows: Record<string, Record<string, unknown>[]>
    ) => {
      const isNext = async () => {
        const [, pending] = (await own.migrate.list()) as [unknown, { file: string }[]]
        return pending[0].file.startsWith(migration)
      }
      while (!(await isNext())) await own.migrate.up()
      for (const [table, items] of Object.entries(rows)) await own(table).insert(items)
      await own.migrate.up()
    }

    const user = (id: string, email = `${id}@example.org`) => ({ id, name: id, email })

    it('make one account of two with the same email address', async () => {
      await runWith('20211119105730_de_duplicate_users', {
        users: [
          user('lower', 'ann@example.org'),
          user('upper', 'Ann@example.org'),
          user('first', 'Bob@example.org'),
          user('second', 'BOB@example.org'),
          user('other')
        ],
        // eslint-disable-next-line camelcase
        user_roles: roles.map(
          ({ name, description, resourceTarget, aclTableName, weight }) => ({
            name,
            description,
            resourceTarget,
            aclTableName,
            weight
          })
        ),
        // eslint-disable-next-line camelcase
        server_acl: [
          { userId: 'lower', role: 'server:user' },
          { userId: 'upper', role: 'server:admin' },
          { userId: 'first', role: 'server:user' },
          { userId: 'second', role: 'server:user' },
          { userId: 'other', role: 'server:user' }
        ],
        streams: ['raised', 'kept', 'added'].map((id) => ({ id, name: id })),
        // eslint-disable-next-line camelcase
        stream_acl: [
          { userId: 'lower', resourceId: 'raised', role: 'stream:reviewer' },
          { userId: 'upper', resourceId: 'raised', role: 'stream:owner' },
          { userId: 'lower', resourceId: 'kept', role: 'stream:owner' },
          { userId: 'upper', resourceId: 'kept', role: 'stream:reviewer' },
          { userId: 'upper', resourceId: 'added', role: 'stream:contributor' }
        ],
        branches: [{ id: 'model', streamId: 'added', authorId: 'upper', name: 'main' }]
      })

      const users = await own('users').pluck('id')
      expect(users).to.have.length(3)
      expect(users).to.include.members(['lower', 'other'])
      expect(await own('server_acl').where({ userId: 'lower' }).pluck('role')).to.eql([
        'server:admin'
      ])
      const access = await own('stream_acl').orderBy('resourceId')
      expect(valuesOf(access, 'resourceId', 'role')).to.deep.equal([
        ['added', 'stream:contributor'],
        ['kept', 'stream:owner'],
        ['raised', 'stream:owner']
      ])
      expect(await own('branches').pluck('authorId')).to.deep.equal(['lower'])
    })

    it('remove invitations to projects that are gone', async () => {
      await runWith('20230517122919_clean_up_invalid_stream_invites', {
        users: [user('inviter')],
        streams: [{ id: 'there', name: 'there' }],
        // eslint-disable-next-line camelcase
        server_invites: ['there', 'gone', null].map((resourceId) => ({
          id: `to-${resourceId}`,
          target: `${resourceId}@example.org`,
          inviterId: 'inviter',
          resourceTarget: resourceId && 'streams',
          resourceId,
          token: `token-${resourceId}`
        }))
      })

      expect(await own('server_invites').pluck('id')).to.have.members([
        'to-there',
        'to-null'
      ])
    })

    it('keep the address of every user in a list of its own', async () => {
      await runWith('20240710154658_user_emails_backfill', {
        users: [
          { ...user('ann'), verified: true },
          { ...user('bob'), verified: false }
        ]
      })

      const emails = await own('user_emails').orderBy('userId')
      expect(valuesOf(emails, 'userId', 'email', 'verified', 'primary')).to.deep.equal([
        ['ann', 'ann@example.org', true, true],
        ['bob', 'bob@example.org', false, true]
      ])
    })

    const now = new Date()
    const workspace = (id: string) => ({
      id,
      name: id,
      slug: id,
      createdAt: now,
      updatedAt: now
    })

    const workspaceRole = (name: string) => ({
      name,
      description: name,
      resourceTarget: 'workspaces',
      aclTableName: 'workspace_acl',
      weight: 100
    })

    it('give every workspace a plan', async () => {
      await runWith('20241202183039_workspace_start_trial', {
        workspaces: [workspace('office')]
      })

      const plans = await own('workspace_plans')
      expect(valuesOf(plans, 'workspaceId', 'name', 'status')).to.deep.equal([
        ['office', 'starter', 'trial']
      ])
    })

    it('give every member of a workspace a seat', async () => {
      await runWith('20250514092509_add_missing_seats', {
        users: [user('ann'), user('bob')],
        workspaces: [workspace('office')],
        // eslint-disable-next-line camelcase
        user_roles: [workspaceRole('workspace:member')],
        // eslint-disable-next-line camelcase
        workspace_acl: ['ann', 'bob'].map((userId) => ({
          userId,
          workspaceId: 'office',
          role: 'workspace:member'
        })),
        // eslint-disable-next-line camelcase
        workspace_seats: [{ workspaceId: 'office', userId: 'ann', type: 'editor' }]
      })

      const seats = await own('workspace_seats').orderBy('userId')
      expect(valuesOf(seats, 'userId', 'type')).to.deep.equal([
        ['ann', 'editor'],
        ['bob', 'viewer']
      ])
    })

    it('name an admin for every payment that is under way', async () => {
      await runWith('20250620072434_add_userId_to_workspaceCheckoutSessions', {
        users: [user('ann')],
        workspaces: [workspace('office'), workspace('empty')],
        // eslint-disable-next-line camelcase
        user_roles: [workspaceRole('workspace:admin')],
        // eslint-disable-next-line camelcase
        workspace_acl: [
          { userId: 'ann', workspaceId: 'office', role: 'workspace:admin' }
        ],
        // eslint-disable-next-line camelcase
        workspace_checkout_sessions: ['office', 'empty'].map((workspaceId) => ({
          id: workspaceId,
          workspaceId,
          url: 'https://example.org',
          workspacePlan: 'pro',
          paymentStatus: 'unpaid',
          billingInterval: 'monthly',
          currency: 'gbp',
          createdAt: now,
          updatedAt: now
        }))
      })

      const sessions = await own('workspace_checkout_sessions').orderBy('id')
      expect(valuesOf(sessions, 'id', 'userId')).to.deep.equal([
        ['empty', ''],
        ['office', 'ann']
      ])
    })
  })
})
