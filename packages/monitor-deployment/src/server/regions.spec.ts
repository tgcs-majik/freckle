import type { DbClient } from '@/clients/knex.js'
import { createDatabase } from '@/test/database.js'
import type { startMonitor } from '@/test/monitor.js'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

describe('the monitor of several regions', () => {
  let main: Awaited<ReturnType<typeof createDatabase>>
  let empty: Awaited<ReturnType<typeof createDatabase>>
  let monitor: Awaited<ReturnType<typeof startMonitor>>
  let getDbClients: () => Promise<DbClient[]>
  let folder: string

  beforeAll(async () => {
    main = await createDatabase(['CREATE TABLE commits ("id" text)'])
    empty = await createDatabase()
    const region = (connectionUri: string, databaseName?: string) => ({
      postgres: { connectionUri, databaseName },
      blobStorage: {
        endpoint: 'http://storage.test',
        accessKey: '',
        secretKey: '',
        bucket: '',
        createBucketIfNotExists: false,
        s3Region: ''
      }
    })
    folder = await mkdtemp(path.join(tmpdir(), 'monitor-'))
    const file = path.join(folder, 'regions.json')
    await writeFile(
      file,
      JSON.stringify({
        main: region(main.url, main.name),
        regions: { empty: region(empty.url), gone: region(`${empty.url}_gone`) }
      })
    )
    vi.stubEnv('FF_WORKSPACES_MULTI_REGION_ENABLED', 'true')
    vi.stubEnv('MULTI_REGION_CONFIG_PATH', file)
    // the modules read the flag when they are loaded
    monitor = await (await import('@/test/monitor.js')).startMonitor()
    getDbClients = (await import('@/clients/knex.js')).getDbClients
  })
  afterAll(async () => {
    await monitor?.stop(await getDbClients())
    await main?.remove()
    await empty?.remove()
    await rm(folder, { recursive: true })
  })

  it('goes on when a region has no tables and another one is gone', async () => {
    await monitor.metrics()
    // the monitor does not wait for the other regions when one fails
    await vi.waitFor(async () => {
      const metrics = await monitor.metrics()
      const regions = (name: string) =>
        Object.keys(metrics)
          .filter((key) => key.startsWith(`${name}{`))
          .map((key) => /region="(.*?)"/.exec(key)?.[1])
          .sort()

      expect(regions('speckle_db_max_connections')).toEqual(['empty', 'main'])
      expect(regions('speckle_db_commits')).toEqual(['main'])
      expect(regions('speckle_db_size')).toEqual(['main']) // the others have no name
      // size of tables, connections, and two for prepared transactions
      expect(metrics['speckle_self_monitor_errors_monitoring_metrics{}']).toBe(4)
    })
  })
})
