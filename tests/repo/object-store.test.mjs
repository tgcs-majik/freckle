// The development object store is defined once, in docker-compose-deps.yml. The example files
// that tell a program how to reach it have to give the address and the key defined there.
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { parse } from 'yaml'

const root = join(import.meta.dirname, '../..')
const read = (path) => readFileSync(join(root, path), 'utf8')

const { ports, environment, ...service } = parse(read('docker-compose-deps.yml'))
  .services.garage
const [, address, containerPort] = ports[0].match(/^(.+):(\d+)$/)
const store = {
  endpoint: `http://${address}`,
  accessKey: environment.GARAGE_DEFAULT_ACCESS_KEY,
  secretKey: environment.GARAGE_DEFAULT_SECRET_KEY
}

test('the store has keys that Garage accepts', () => {
  assert.match(store.accessKey, /^GK[0-9a-f]{32}$/)
  assert.match(store.secretKey, /^[0-9a-f]{64}$/)
})

test('the store can change nothing but its data', () => {
  assert.equal(service.read_only, true)
  assert.deepEqual(service.cap_drop, ['ALL'])
  assert.equal(service.cap_add, undefined)
  assert.equal(service.privileged, undefined)
  assert.deepEqual(service.security_opt, ['no-new-privileges:true'])
  const writable = service.volumes.filter((volume) => !volume.endsWith(':ro'))
  assert.deepEqual(writable, ['garage-data:/data'])
})

test('the example environment of the server points at the store', () => {
  const env = parseEnv(read('packages/server/.env.example'))
  assert.deepEqual(
    {
      endpoint: env.S3_ENDPOINT,
      accessKey: env.S3_ACCESS_KEY,
      secretKey: env.S3_SECRET_KEY
    },
    store
  )
})

test('the server in docker-compose-speckle.yml points at the store', () => {
  const env = parse(read('docker-compose-speckle.yml')).services['speckle-server']
    .environment
  assert.equal(env.S3_ENDPOINT, `http://garage:${containerPort}`)
  assert.deepEqual(
    {
      endpoint: env.S3_PUBLIC_ENDPOINT,
      accessKey: env.S3_ACCESS_KEY,
      secretKey: env.S3_SECRET_KEY
    },
    store
  )
})

const regionFiles = globSync('packages/*/multiregion*.example.json', { cwd: root })
assert.ok(regionFiles.length > 0, 'no multiregion example found')
for (const path of regionFiles)
  test(`every region in ${path} has its own bucket in the store`, () => {
    const { main, regions } = JSON.parse(read(path))
    const blobStorages = [main, ...Object.values(regions)].map((r) => r.blobStorage)
    for (const { endpoint, accessKey, secretKey, bucket } of blobStorages) {
      assert.deepEqual({ endpoint, accessKey, secretKey }, store)
      assert.ok(bucket)
    }
    const buckets = blobStorages.map((b) => b.bucket)
    assert.equal(new Set(buckets).size, buckets.length, `shared bucket in ${buckets}`)
  })
