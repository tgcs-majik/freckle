import { getDbClients } from '@/clients/knex.js'
import { appFactory } from '@/observability/metricsApp.js'
import { createDatabase } from '@/test/database.js'
import { startMonitor } from '@/test/monitor.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

describe('the monitor of one database', () => {
  let database: Awaited<ReturnType<typeof createDatabase>>
  let monitor: Awaited<ReturnType<typeof startMonitor>>

  beforeAll(async () => {
    database = await createDatabase([
      ...['users', 'streams', 'commits', 'objects'].map(
        (table) => `CREATE TABLE ${table} ("id" text)`
      ),
      `CREATE TABLE file_uploads ("fileType" text, "convertedStatus" int, "fileSize" int)`,
      `INSERT INTO file_uploads VALUES ('ifc', 2, 10), ('IFC', 2, 20), ('ifc', 3, 5), ('stl', 2, 7)`,
      `CREATE TABLE object_preview ("previewStatus" int)`,
      `INSERT INTO object_preview VALUES (1), (2), (2)`,
      `CREATE TABLE webhooks_events (status int)`,
      `INSERT INTO webhooks_events VALUES (0), (2), (2)`
    ])
    vi.stubEnv('PG_CONNECTION_STRING', database.url)
    monitor = await startMonitor()
  })
  afterAll(async () => {
    await monitor?.stop(await getDbClients())
    await database?.remove()
  })

  it('tells what it is', async () => {
    const response = await monitor.get('/')
    expect(await response.text()).toBe('Speckle database monitoring, at your service.')
  })

  it('answers with JSON when there is no such page', async () => {
    const response = await monitor.get('/nothing')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ message: 'Not Found: /nothing' })
  })

  it('counts nothing in tables that Postgres has not analysed yet', async () => {
    expect(await monitor.metrics()).toMatchObject({
      'speckle_db_users{}': 0,
      'speckle_db_streams{}': 0,
      'speckle_db_commits{region="main"}': 0,
      'speckle_db_objects{region="main"}': 0
    })
  })

  it('counts files, previews and webhooks by status, also where there are none', async () => {
    const metrics = await monitor.metrics()
    const only = (name: string) =>
      Object.fromEntries(
        Object.entries(metrics).filter(([key]) => key.startsWith(`${name}{`))
      )
    expect(only('speckle_db_fileimports')).toEqual({
      'speckle_db_fileimports{filetype="ifc",status="2",region="main"}': 2,
      'speckle_db_fileimports{filetype="ifc",status="3",region="main"}': 1,
      'speckle_db_fileimports{filetype="stl",status="2",region="main"}': 1,
      'speckle_db_fileimports{filetype="stl",status="3",region="main"}': 0
    })
    expect(only('speckle_db_filesize')).toEqual({
      'speckle_db_filesize{filetype="ifc",region="main"}': 35,
      'speckle_db_filesize{filetype="stl",region="main"}': 7
    })
    expect(only('speckle_db_previews')).toEqual({
      'speckle_db_previews{region="main",status="0"}': 0,
      'speckle_db_previews{region="main",status="1"}': 1,
      'speckle_db_previews{region="main",status="2"}': 2,
      'speckle_db_previews{region="main",status="3"}': 0
    })
    expect(only('speckle_db_webhooks')).toEqual({
      'speckle_db_webhooks{status="0",region="main"}': 1,
      'speckle_db_webhooks{status="1",region="main"}': 0,
      'speckle_db_webhooks{status="2",region="main"}': 2,
      'speckle_db_webhooks{status="3",region="main"}': 0
    })
  })

  it('measures the database itself', async () => {
    const metrics = await monitor.metrics()
    expect(metrics['speckle_db_size{region="main"}']).toBeGreaterThan(1_000_000)
    expect(metrics['speckle_db_max_connections{region="main"}']).toBeGreaterThan(0)
    expect(metrics).toMatchObject({
      'speckle_db_prepared_transactions{region="main"}': 0,
      'speckle_db_max_prepared_transactions{region="main"}': expect.any(
        Number
      ) as number,
      'speckle_db_tablesize{table="users",region="main"}': 0,
      'speckle_db_tablesize{table="file_uploads",region="main"}': 8192,
      'speckle_self_monitor_errors_monitoring_metrics{}': 0
    })
  })

  it('collects the metrics once, also for a second app', () => {
    appFactory()
    expect(monitor.rounds).toHaveLength(1)
  })
})
