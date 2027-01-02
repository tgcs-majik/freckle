import type { Logger } from '@/observability/logging'
import { initPrometheusRegistry } from '@/observability'
import { initKnexPrometheusMetrics } from '@/observability/components/knex/knexMonitoring'
import {
  enterNewRequestContext,
  getRequestContext
} from '@/observability/utils/requestContext'
import { beforeEachContext, initializeTestServer } from '@/test/hooks'
import { outsideOfRequests } from '@/test/helpers'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import { EventEmitter } from 'events'
import type { Knex } from 'knex'

describe('Metrics and logs of the database @observability', () => {
  const region = cryptoRandomString({ length: 10 })
  const pool = new EventEmitter()
  const database = Object.assign(new EventEmitter(), { client: { pool } })

  let logged: { level: string; info: Record<string, unknown> }[] = []
  const log = (level: string) => (info: Record<string, unknown>) =>
    logged.push({ level, info })
  const logger = {
    debug: log('debug'),
    warn: log('warn'),
    child: () => logger
  } as unknown as Logger

  const register = () =>
    initKnexPrometheusMetrics({
      registers: [initPrometheusRegistry()],
      getAllDbClients: async () => [
        { client: database as unknown as Knex, isMain: false, regionKey: region }
      ],
      logger
    })

  const realNow = performance.now
  let now = 1000

  before(async () => {
    // the first server of a process makes the metrics
    await initializeTestServer(await beforeEachContext())
    await register()
    performance.now = () => now
  })
  after(() => {
    performance.now = realNow
  })
  beforeEach(() => {
    logged = []
  })

  /** What was measured for this database since the last call */
  const measure = async (name: string) => {
    const metric = initPrometheusRegistry().getSingleMetric(
      `speckle_server_knex_${name}`
    )!
    const { values } = (await metric.get()) as {
      values: {
        value: number
        metricName?: string
        labels: Record<string, string | number>
      }[]
    }
    const own = values.filter(({ labels }) => labels.region === region)
    const valueOf = (end: string) =>
      own.find(({ metricName }) => metricName?.endsWith(end))?.value
    return own.length
      ? { sum: valueOf('_sum'), count: valueOf('_count'), first: own[0] }
      : undefined
  }

  const query = (id: string, more: object = {}) => ({
    __knexQueryUid: id,
    __stackTrace: 'the caller',
    method: 'first',
    sql: 'select ?',
    bindings: [1],
    ...more
  })

  /** Runs a query that takes so many milliseconds */
  const run = (data: ReturnType<typeof query>, duration: number, error?: unknown) => {
    database.emit('query', data)
    now += duration
    if (error) database.emit('query-error', error, data)
    else database.emit('query-response', {}, data)
  }

  it('tell how long a query took', async () => {
    outsideOfRequests(() => run(query('fast'), 250))

    expect(logged).to.have.length(1)
    expect(logged[0]).to.deep.equal({
      level: 'debug',
      info: {
        region,
        sql: 'select ?',
        sqlMethod: 'select',
        sqlQueryId: 'fast',
        sqlQueryDurationMs: 250,
        sqlNumberBindings: 1,
        trace: 'the caller'
      }
    })
    const { sum, count, first } = (await measure('query_duration'))!
    expect({ sum, count }).to.deep.equal({ sum: 0.25, count: 1 })
    expect(first.labels).to.include({ sqlMethod: 'select', sqlNumberBindings: 1 })
  })

  it('warn about a slow query', () => {
    run(
      query('slow', { method: '', bindings: undefined, __stackTrace: undefined }),
      501
    )

    const [{ level, info }] = logged
    expect(level).to.equal('warn')
    expect(info).to.include({ sqlMethod: 'unknown', sqlNumberBindings: -1 })
    expect(info.trace).to.be.a('string')
  })

  it('count the queries that failed, without the values that were sent', async () => {
    const error = Object.assign(new Error('no'), { code: '23505', detail: '(a@b.c)' })
    run(query('failed', { method: 'insert' }), 100, error)

    const [{ level, info }] = logged
    expect(level).to.equal('warn')
    expect(info).to.include({ sqlMethod: 'insert', sqlQueryDurationMs: 100 })
    expect(info.err).to.include({ code: '23505' }).and.not.to.have.property('detail')
    const { first } = (await measure('query_errors'))!
    expect(first).to.deep.include({
      value: 1,
      labels: { region, sqlMethod: 'insert', sqlNumberBindings: 1 }
    })
  })

  it('know about queries that began before', () => {
    const data = query('old', { bindings: [], __stackTrace: undefined })
    database.emit('query-response', {}, data)
    database.emit('query-error', 'text', data)

    expect(logged.map(({ level }) => level)).to.deep.equal(['debug', 'warn'])
    expect(logged[1].info).to.include({ err: 'text', sqlNumberBindings: -1 })
  })

  it('tell for which request or task a query was', () => {
    for (const [context, ids] of [
      [{ reqId: 'request' }, { req: { id: 'request' } }],
      [{ taskId: 'task', taskName: 'Cleaning' }, { taskId: { id: 'task' } }]
    ] as const) {
      logged = []
      outsideOfRequests(() => {
        enterNewRequestContext({ ...context, logger })
        run(query('one'), 20)
        run(query('two'), 30, new Error('no'))
        database.emit('query-response', {}, query('old'))
        database.emit('query-error', 'text', query('old'))

        expect(getRequestContext()?.dbMetrics).to.deep.equal({
          totalCount: 4,
          totalDuration: 50
        })
      })
      expect(logged).to.have.length(4)
      for (const { info } of logged) expect(info).to.deep.include(ids)
    }
  })

  it('tell in seconds how long a connection was waited for and used', async () => {
    const connection = { __knexUid: 'connection' }
    pool.emit('acquireRequest', 1)
    now += 2000
    pool.emit('acquireSuccess', 1, connection)
    now += 3000
    pool.emit('release', connection)

    const waited = await measure('connection_acquisition_duration')
    expect(waited).to.include({ sum: 2, count: 1 })
    const used = await measure('connection_usage_duration')
    expect(used).to.include({ sum: 3, count: 1 })
  })

  it('leave out what they know nothing about', async () => {
    const used = await measure('connection_usage_duration')
    const waited = await measure('connection_acquisition_duration')
    for (const connection of [null, 'text', {}, { __knexUid: '' }, { __knexUid: 1 }]) {
      pool.emit('acquireSuccess', 2, connection)
      pool.emit('release', connection)
    }
    pool.emit('release', { __knexUid: 'other' })
    pool.emit('stopReaping')

    expect(await measure('connection_usage_duration')).to.deep.equal(used)
    expect(await measure('connection_acquisition_duration')).to.deep.equal(waited)
    expect(await measure('connection_pool_reaping_duration')).to.be.undefined
  })

  it('count the connections that nobody got', async () => {
    pool.emit('acquireRequest', 3)
    now += 4000
    pool.emit('acquireFail', 3, new Error('full'))

    expect(logged[0]).to.have.property('level', 'warn')
    expect(logged[0].info).to.include({ connectionAcquisitionDurationMs: 4000 })
    const { first } = (await measure('connection_acquisition_errors'))!
    expect(first).to.deep.include({ value: 1, labels: { region } })
  })

  it('tell in seconds how long it took to remove idle connections', async () => {
    pool.emit('startReaping')
    now += 1000
    pool.emit('stopReaping')

    const reaping = await measure('connection_pool_reaping_duration')
    expect(reaping).to.include({ sum: 1, count: 1 })
  })

  it('watch every database once', async () => {
    await register()
    run(query('again'), 10)
    expect(logged).to.have.length(1)
  })
})
