import { getDbClients } from '@/clients/knex.js'
import { databaseMetrics, startMonitor, withoutDatabase } from '@/test/monitor.js'
import { randomUUID } from 'crypto'
import prometheusClient from 'prom-client'
import { expect, it, vi } from 'vitest'

it('serves what it can when it cannot measure itself or reach the database', async () => {
  // without the settings of a pool, the name of the database comes from the address
  vi.stubEnv(
    'PG_CONNECTION_STRING',
    `postgres://speckle:speckle@127.0.0.1/gone_${randomUUID()}`
  )
  const collectDefaultMetrics = vi
    .spyOn(prometheusClient, 'collectDefaultMetrics')
    .mockImplementationOnce(() => {
      throw new Error('no default metrics')
    })

  const first = await startMonitor()
  expect(await (await first.get('/metrics')).text()).not.toContain('speckle_')
  await first.stop([])

  // the second start tries again
  const second = await startMonitor()
  expect(collectDefaultMetrics).toHaveBeenCalledTimes(2)
  const metrics = await second.metrics()
  expect(databaseMetrics(metrics)).toEqual(withoutDatabase)
  // size of database and tables, connections, and two for prepared transactions
  expect(metrics['speckle_self_monitor_errors_monitoring_metrics{}']).toBe(5)
  await second.stop(await getDbClients())
})
