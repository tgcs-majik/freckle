import { databaseMetrics, startMonitor, withoutDatabase } from '@/test/monitor.js'
import { expect, it, vi } from 'vitest'

vi.mock('@/clients/knex.js', () => ({ getDbClients: () => Promise.resolve([]) }))

it('collects nothing when there is no main database', async () => {
  const monitor = await startMonitor()
  const metrics = await monitor.metrics()
  expect(databaseMetrics(metrics)).toEqual(withoutDatabase)
  expect(metrics['speckle_self_monitor_errors_monitoring_metrics{}']).toBe(0)
  await monitor.stop([])
})
