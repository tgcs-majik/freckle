import { startServer, stopServer } from '@/server/server.js'
import { getDbClients } from '@/clients/knex.js'
import { knex, type Knex } from 'knex'
import { randomUUID } from 'crypto'
import { once } from 'events'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// the Postgres of docker-compose-deps.yml
const postgresUrl = 'postgres://speckle:speckle@127.0.0.1'

describe('the server of the monitor', () => {
  const database = `monitor_test_${randomUUID().replaceAll('-', '')}`
  let admin: Knex
  let server: Server
  const get = (path: string) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)

  beforeAll(async () => {
    admin = knex({ client: 'pg', connection: `${postgresUrl}/speckle` })
    await admin.raw(`CREATE DATABASE ${database}`)
    const db = knex({ client: 'pg', connection: `${postgresUrl}/${database}` })
    for (const table of ['users', 'streams', 'commits', 'objects'])
      await db.raw(`CREATE TABLE ${table} ("id" text)`)
    await db.destroy()

    vi.stubEnv('PG_CONNECTION_STRING', `${postgresUrl}/${database}`)
    vi.stubEnv('METRICS_COLLECTION_PERIOD_SECONDS', '1')
    server = startServer({ serveOnRandomPort: true }).metricsServer
    await once(server, 'listening')
  })
  afterAll(async () => {
    stopServer({ server })
    for (const { client } of await getDbClients()) await client.destroy()
    await admin.raw(`DROP DATABASE ${database} WITH (FORCE)`)
    await admin.destroy()
  })

  it('answers with JSON when there is no such page', async () => {
    const response = await get('/nothing')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ message: 'Not Found: /nothing' })
  })

  it('counts nothing in tables that Postgres has not analysed yet', async () => {
    const counts = await vi.waitFor(
      async () => {
        const metrics = await (await get('/metrics')).text()
        const lines = metrics.match(
          /^speckle_db_(users|streams|commits|objects)\{.*$/gm
        )
        expect(lines).toHaveLength(4)
        return lines?.map((line) => line.replace(/\{.*\}/, ''))
      },
      { timeout: 10_000, interval: 100 }
    )
    expect(counts?.sort()).toEqual([
      'speckle_db_commits 0',
      'speckle_db_objects 0',
      'speckle_db_streams 0',
      'speckle_db_users 0'
    ])
  })
})
