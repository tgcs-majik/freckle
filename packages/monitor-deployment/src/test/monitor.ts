import type { DbClient } from '@/clients/knex.js'
import { startServer, stopServer } from '@/server/server.js'
import { once } from 'events'
import type { AddressInfo } from 'net'
import { expect, vi } from 'vitest'

export const databaseMetrics = (metrics: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(metrics).filter(([name]) => name.startsWith('speckle_db'))
  )
/** prom-client gives 0 for a metric without labels that was never set */
export const withoutDatabase = { 'speckle_db_streams{}': 0, 'speckle_db_users{}': 0 }

/** Starts the monitor with the settings in the environment, and reads what it serves */
export const startMonitor = async () => {
  vi.stubEnv('METRICS_COLLECTION_PERIOD_SECONDS', '1234')
  // the test collects, once, so that a second round cannot change what it reads
  const rounds: (() => void)[] = []
  const { setInterval } = globalThis
  vi.spyOn(globalThis, 'setInterval').mockImplementation((callback, ms) => {
    if (ms !== 1_234_000) return setInterval(callback, ms)
    rounds.push(callback)
    return undefined as unknown as NodeJS.Timeout
  })
  const { metricsServer: server } = startServer({ serveOnRandomPort: true })
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const get = (path: string) => fetch(`http://127.0.0.1:${port}${path}`)

  /** The metrics by name and labels, without the labels that all of them have */
  const readMetrics = async () => {
    const lines = (await (await get('/metrics')).text()).split('\n')
    return Object.fromEntries(
      lines
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => {
          const [, name, value] = line.match(/^(.*) (\S+)$/) ?? []
          return [
            name.replace(/,?project="speckle-server",app="monitor-deployment"/, ''),
            Number(value)
          ]
        })
    )
  }
  const collect = async () => {
    for (const round of rounds) round()
    return vi.waitFor(
      async () => {
        const metrics = await readMetrics()
        expect(metrics['speckle_self_monitor_time_monitoring_metrics_count{}']).toBe(1)
      },
      { timeout: 20_000, interval: 50 }
    )
  }
  let collected: ReturnType<typeof collect> | undefined
  return {
    get,
    rounds,
    /** The metrics after the monitor has collected them */
    metrics: async () => {
      await (collected ??= collect())
      return readMetrics()
    },
    stop: async (clients: DbClient[]) => {
      stopServer({ server })
      for (const { client } of clients) await client.destroy()
    }
  }
}
