'use strict'
// Starts the service as its image does, with webhooks in Postgres and a server that gets them.

const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHmac, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const http = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { text } = require('node:stream/consumers')
const { after, afterEach, before, test } = require('node:test')
const { setTimeout: wait } = require('node:timers/promises')
const { knex } = require('knex')

// the Postgres of docker-compose-deps.yml
const postgresUrl = 'postgres://speckle:speckle@127.0.0.1/speckle'

/** Webhooks in a schema of their own, in the tables that the server makes */
const createRegion = async () => {
  const schema = `webhook_test_${randomUUID().replaceAll('-', '')}`
  const db = knex({ client: 'pg', connection: postgresUrl, searchPath: [schema] })
  await db.raw(`CREATE SCHEMA ${schema}`)
  await db.raw(`CREATE TABLE webhooks_config (
    "id" varchar(255) PRIMARY KEY, "url" text, "secret" varchar(255), "enabled" boolean
  )`)
  await db.raw(`CREATE TABLE webhooks_events (
    "id" varchar(255) PRIMARY KEY,
    "webhookId" varchar(255) REFERENCES webhooks_config,
    "status" integer NOT NULL DEFAULT 0,
    "statusInfo" text NOT NULL DEFAULT 'Pending',
    "lastUpdate" timestamptz NOT NULL DEFAULT now(),
    "payload" text
  )`)
  return {
    url: `${postgresUrl}?options=-c%20search_path%3D${schema}`,
    db,
    addWebhook: (id, url, secret) => db('webhooks_config').insert({ id, url, secret }),
    addEvent: (id, webhookId) =>
      db('webhooks_events').insert({
        id,
        webhookId,
        lastUpdate: db.raw(`now() - interval '1 hour'`),
        payload: JSON.stringify(event)
      }),
    event: (id) => db('webhooks_events').where({ id }).first(),
    remove: async () => {
      await db.raw(`DROP SCHEMA ${schema} CASCADE`)
      await db.destroy()
    }
  }
}

const event = { streamId: 'project', event: { userId: 'user' } }

let requests = []
const receiver = http.createServer(async (req, res) => {
  requests.push({ url: req.url, headers: req.headers, body: await text(req) })
  res.writeHead(req.url === '/broken' ? 500 : 200).end()
})
let receiverUrl, main, folder

before(async () => {
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  receiverUrl = `http://127.0.0.1:${receiver.address().port}`
  main = await createRegion()
  await main.addWebhook('good', `${receiverUrl}/good`, 'secret')
  await main.addWebhook('open', `${receiverUrl}/open`, null)
  await main.addWebhook('broken', `${receiverUrl}/broken`, 'secret')
  folder = await mkdtemp(join(tmpdir(), 'webhook-service-'))
})
after(async () => {
  receiver.close()
  await main?.remove()
  await rm(folder, { recursive: true })
})

const freePort = async () => {
  const server = http.createServer().listen(0)
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

let service, exited, metricsPort
const start = async (env) => {
  metricsPort = await freePort()
  service = spawn(process.execPath, [join(__dirname, '../src/main.js')], {
    env: {
      // nothing else of the environment, or it could use the databases that someone has set up
      NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE,
      ALLOW_LOCAL_NETWORK: 'true',
      LOG_LEVEL: 'silent',
      PG_CONNECTION_STRING: main.url,
      PROMETHEUS_METRICS_PORT: metricsPort,
      ...env
    },
    stdio: 'inherit'
  })
  exited = once(service, 'exit')
}
const stop = async () => {
  service.kill('SIGTERM')
  const kill = setTimeout(() => service.kill('SIGKILL'), 20_000)
  const [code] = await exited
  clearTimeout(kill)
  return code
}
afterEach(async () => {
  requests = []
  await stop()
})

const until = async (check) => {
  const end = Date.now() + 30_000
  for (;;) {
    const result = await check()
    if (result) return result
    assert.ok(Date.now() < end, 'it took too long')
    await wait(50)
  }
}
const isDone = (region, id) =>
  until(async () => {
    const row = await region.event(id)
    return row.status > 1 && row
  })

test('calls a webhook for an event, and signs what it sends', async () => {
  const begin = Date.now()
  await main.addEvent('first', 'good')
  await start()

  const { status, statusInfo, lastUpdate } = await isDone(main, 'first')

  assert.equal(status, 2)
  assert.equal(statusInfo, 'Webhook called')
  assert.ok(lastUpdate >= begin)
  const [{ url, headers, body }] = requests
  assert.equal(url, '/good')
  assert.deepEqual(JSON.parse(body), { payload: event })
  const signature = createHmac('sha256', 'secret').update(body).digest('hex')
  assert.equal(headers['x-webhook-signature'], signature)

  // it goes on with an event that comes later, here for a webhook without a secret
  await main.addEvent('second', 'open')
  assert.equal((await isDone(main, 'second')).status, 2)
  assert.equal(requests.length, 2)

  // the health check of the Helm chart looks at this file
  const health = () => readFile('/tmp/last_successful_query', 'utf8')
  await until(async () => Number(await health()) >= begin)
  assert.equal(await stop(), 0)
})

test('keeps what went wrong, counts it and goes on', async () => {
  // the last one cannot even be marked as failed
  await main.db.raw(`ALTER TABLE webhooks_events
    ADD CONSTRAINT "stuck" CHECK (id <> 'stuck' OR status <> 3)`)
  await main.addEvent('broken', 'broken')
  await main.addEvent('orphan', null)
  await main.addEvent('stuck', null)
  await main.addEvent('last', 'good')
  await start()

  assert.equal((await isDone(main, 'last')).status, 2)

  assert.deepEqual(
    requests.map(({ url }) => url),
    ['/broken', '/good'] // the oldest event first
  )
  const broken = await main.event('broken')
  assert.equal(broken.status, 3)
  assert.match(broken.statusInfo, /Calling webhook was unsuccessful/)
  const orphan = await main.event('orphan')
  assert.equal(orphan.status, 3)
  assert.match(orphan.statusInfo, /DB inconsistent/)
  assert.equal((await main.event('stuck')).status, 1)

  const get = async (path) =>
    (await fetch(`http://127.0.0.1:${metricsPort}${path}`)).text()
  const metrics = await get('/metrics')
  const value = (name) => {
    const line = metrics.split('\n').find((line) => line.startsWith(name))
    return Number(line?.split(' ').at(-1))
  }
  assert.equal(value('speckle_server_operation_errors{op="webhook"'), 2)
  assert.equal(value('speckle_server_operation_errors{op="main_loop"'), 1)
  assert.equal(value('speckle_server_operation_duration_count{op="webhook"'), 3)
  assert.equal(value('speckle_server_knex_query_errors'), 1)
  assert.ok(value('speckle_server_knex_query_duration_count') > 8)
  assert.equal(
    value('speckle_server_knex_used') + value('speckle_server_knex_remaining_capacity'),
    1
  )
  assert.match(await get('/'), /prometheus metrics/)
})

test('serves the databases of all regions', async () => {
  const region = await createRegion()
  try {
    await region.addWebhook('there', `${receiverUrl}/there`, 'secret')
    await region.addEvent('there', 'there')
    await main.addEvent('here', 'good')
    const blobStorage = {
      endpoint: 'http://storage.test',
      accessKey: '',
      secretKey: '',
      bucket: '',
      createBucketIfNotExists: false,
      s3Region: ''
    }
    const path = join(folder, 'regions.json')
    const config = {
      main: { postgres: { connectionUri: main.url }, blobStorage },
      regions: { there: { postgres: { connectionUri: region.url }, blobStorage } }
    }
    await writeFile(path, JSON.stringify(config))
    await start({
      FF_WORKSPACES_MULTI_REGION_ENABLED: 'true',
      MULTI_REGION_CONFIG_PATH: path
    })

    assert.equal((await isDone(main, 'here')).status, 2)
    assert.equal((await isDone(region, 'there')).status, 2)
    await stop()
  } finally {
    await region.remove()
  }
})
