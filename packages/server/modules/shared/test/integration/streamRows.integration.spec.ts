import { db } from '@/db/knex'
import { streamRows } from '@/modules/shared/helpers/dbHelper'
import { expect } from 'chai'
import knex, { type Knex } from 'knex'
import { setTimeout as sleep } from 'node:timers/promises'

describe('streamRows @shared', () => {
  let oneConnection: Knex

  beforeEach(() => {
    oneConnection = knex({
      ...(db.client as Knex.Client).config,
      pool: { min: 0, max: 1 },
      acquireConnectionTimeout: 1000
    })
  })
  afterEach(async () => await oneConnection.destroy())

  const series = (count: number) =>
    streamRows<{ pid: number }>(
      oneConnection
        .select(oneConnection.raw('pg_backend_pid() as pid'))
        .from(oneConnection.raw('generate_series(1, ?)', [count])),
      500
    )
  const countRows = async (rows: AsyncIterable<unknown>) => {
    let count = 0
    for await (const row of rows) if (row) count++
    return count
  }
  const failure = async (promise: Promise<unknown>) =>
    await promise.then(
      () => expect.fail('it did not fail'),
      (e: Error) => e
    )
  const expectFreeConnection = async () =>
    expect((await oneConnection.raw('select 1 as one')).rows).to.deep.equal([
      { one: 1 }
    ])

  it('gives all rows, also when they need several batches', async () => {
    expect(await countRows(series(1234))).to.equal(1234)
    await expectFreeConnection()
  })

  it('frees the connection when it is stopped halfway', async () => {
    const rows = series(1_000_000)
    await rows.next()
    await rows.return()
    await expectFreeConnection()
  })

  it('frees the connection when it is stopped while it waits for the first row', async () => {
    const rows = series(1_000_000)
    await Promise.all([rows.next(), rows.return()])
    await expectFreeConnection()
  })

  it('frees the connection when the query fails', async () => {
    const rows = streamRows(oneConnection.select('*').from('no_such_table'), 500)
    expect(await failure(rows.next()))
      .to.have.property('message')
      .that.includes('no_such_table')
    await expectFreeConnection()
  })

  it('fails and frees the connection when the connection is lost', async () => {
    const rows = series(1_000_000)
    const first = await rows.next()
    await db.raw('select pg_terminate_backend(?)', [first.value!.pid])
    await failure(countRows(rows))
    await expectFreeConnection()
  })

  it('fails when no connection becomes free', async () => {
    const first = series(1_000_000)
    await first.next()
    expect(await failure(series(1).next())).to.have.property('name', 'KnexTimeoutError')
    await first.return()
    await expectFreeConnection()
  })

  it('gives the connection to one waiting transaction at a time', async () => {
    let busy = 0
    const transaction = async () =>
      await oneConnection.transaction(async (trx) => {
        expect(++busy, 'transactions that share the connection').to.equal(1)
        await trx.raw('select 1')
        await sleep(20)
        busy--
      })
    const rows = series(1000)
    await rows.next()
    await Promise.all([countRows(rows), transaction(), transaction()])
  })
})
