import { init as dbMaxPreparedTransactions } from '@/observability/metrics/dbMaxPerparedTransactions.js'
import { init as dbPreparedTransactions } from '@/observability/metrics/dbPreparedTransactions.js'
import { init as dbSize } from '@/observability/metrics/dbSize.js'
import { init as maxConnections } from '@/observability/metrics/maxConnections.js'
import type { MetricInitializer } from '@/observability/types.js'
import type { Knex } from 'knex'
import type { Logger } from 'pino'
import prometheusClient from 'prom-client'
import { expect, it, vi } from 'vitest'

const metrics: [string, MetricInitializer][] = [
  ['db_max_prepared_transactions', dbMaxPreparedTransactions],
  ['db_prepared_transactions', dbPreparedTransactions],
  ['db_size', dbSize],
  ['db_max_connections', maxConnections]
]
it.each(metrics)('%s is not set when the database gives no row', async (name, init) => {
  const logger = { info: vi.fn(), error: vi.fn() }
  const client = { raw: () => Promise.resolve({ rows: [] }) } as unknown as Knex
  const collect = init({
    labelNames: [],
    namePrefix: 'test',
    logger: logger as unknown as Logger
  })
  await collect({
    dbClients: [{ client, regionKey: 'main', isMain: true, databaseName: 'db' }],
    mainDbClient: client,
    labels: {}
  })
  const metric = await prometheusClient.register.getSingleMetric(`test_${name}`)?.get()
  expect(metric?.values).toEqual([])
  expect(logger.error).toHaveBeenCalledWith(
    { region: 'main' },
    expect.stringContaining('This is odd.')
  )
})
