'use strict'
// What the service does without settings

const assert = require('node:assert/strict')
const { afterEach, beforeEach, test } = require('node:test')

const original = { ...process.env }
const folder = process.cwd()
beforeEach(() => {
  process.env = {}
})
afterEach(() => {
  process.env = { ...original }
  process.chdir(folder)
  // The modules read their settings once, when they are loaded
  for (const path of Object.keys(require.cache)) delete require.cache[path]
})

test('logs from the level info', () => {
  const { logger } = require('../src/observability/logging')
  assert.equal(logger.level, 'info')
})

test('uses the database of the development set-up, with one set of connections', async () => {
  const getDbClients = require('../src/knex')
  const clients = await getDbClients()

  assert.deepEqual(Object.keys(clients), ['main'])
  const { connectionSettings, pool } = clients.main.public.client
  assert.equal(
    connectionSettings.connectionString,
    'postgres://speckle:speckle@127.0.0.1/speckle'
  )
  assert.equal(pool.max, 1)
  assert.equal(await getDbClients(), clients)
})

test('looks for the regions in multiregion.json', async () => {
  process.env.FF_WORKSPACES_MULTI_REGION_ENABLED = 'true'
  process.chdir('/') // the folder of the package can have this file
  const getDbClients = require('../src/knex')
  await assert.rejects(getDbClients(), /not found at path: multiregion\.json/)
})

test('serves its metrics once', async (t) => {
  const http = require('node:http')
  const listen = t.mock.method(http.Server.prototype, 'listen', () => {})
  const { initPrometheusMetrics } = require('../src/observability/prometheusMetrics')

  await initPrometheusMetrics()
  await initPrometheusMetrics()

  assert.deepEqual(
    listen.mock.calls.map((call) => call.arguments),
    [[9095]]
  )
})
