import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Knex } from 'knex'
import { pino } from 'pino'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  configureKnexClient,
  createKnexConfig,
  getConnectionSettings,
  loadMultiRegionsConfig,
  obfuscateConnectionString,
  regionConfigSchema
} from './db.js'

describe('Database Configuration', () => {
  let baseNodeEnv: string

  beforeAll(() => {
    baseNodeEnv = process.env.NODE_ENV || ''
  })

  afterEach(() => {
    process.env.NODE_ENV = baseNodeEnv
  })

  it('regionConfigSchema does not allow skipInitialization in non-test environments', () => {
    const validConfig = {
      postgres: {
        connectionUri: 'postgres://user:password@host:port/dbname',
        databaseName: 'dbname',
        privateConnectionUri: 'postgres://user:password@host:port/dbname',
        publicTlsCertificate: 'cert',
        skipInitialization: false
      },
      blobStorage: {
        endpoint: 'https://s3.example.com',
        publicEndpoint: 'https://public.s3.example.com',
        accessKey: 'accessKey',
        secretKey: 'secretKey',
        bucket: 'bucketName',
        createBucketIfNotExists: true,
        s3Region: 'us-west-1'
      }
    }

    process.env.NODE_ENV = 'test' // this should work
    expect(() => regionConfigSchema.parse(validConfig)).not.toThrow()

    const invalidConfig = {
      ...validConfig,
      postgres: { ...validConfig.postgres, skipInitialization: true }
    }

    process.env.NODE_ENV = 'production' // this should throw
    expect(() => regionConfigSchema.parse(invalidConfig)).toThrow(
      /skipInitialization can only be set when NODE_ENV is \\\"test\\\"/
    )
  })
})

describe('loadMultiRegionsConfig', () => {
  let folder: string
  const write = async (content: string) => {
    const path = join(folder, 'multiregion.json')
    await writeFile(path, content)
    return path
  }

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'multiregion-'))
  })
  afterAll(async () => {
    await rm(folder, { recursive: true })
  })

  const region = {
    postgres: { connectionUri: 'postgres://user:password@host/dbname' },
    blobStorage: {
      endpoint: 'https://s3.example.com',
      accessKey: 'accessKey',
      secretKey: 'secretKey',
      bucket: 'bucketName',
      createBucketIfNotExists: true,
      s3Region: 'us-west-1'
    }
  }

  it('reads the regions', async () => {
    const config = { main: region, regions: { eu: region } }
    const path = await write(JSON.stringify(config))
    await expect(loadMultiRegionsConfig({ path })).resolves.toEqual(config)
  })

  it('says what is wrong with the file, and where it is', async () => {
    const missing = join(folder, 'missing.json')
    await expect(loadMultiRegionsConfig({ path: missing })).rejects.toThrow(
      `Multi-region config file not found at path: ${missing}`
    )
    await expect(
      loadMultiRegionsConfig({ path: await write('{"main":') })
    ).rejects.toThrow(/multiregion.json' is not valid JSON/)
    await expect(
      loadMultiRegionsConfig({ path: await write('{"main":{},"regions":{}}') })
    ).rejects.toThrow(/multiregion.json' does not fit the schema: .*postgres/s)

    const shortKey = { main: region, regions: {}, defaultProjectRegionKey: 'eu' }
    await expect(
      loadMultiRegionsConfig({ path: await write(JSON.stringify(shortKey)) })
    ).rejects.toThrow('defaultProjectRegionKey')
  })

  it('passes on any other failure to read', async () => {
    await expect(loadMultiRegionsConfig({ path: folder })).rejects.toThrow('EISDIR')
  })
})

describe('the set-up of knex', () => {
  const args = {
    migrationDirs: ['/migrations'],
    logger: pino({ enabled: false }),
    maxConnections: 7,
    applicationName: 'test',
    connectionAcquireTimeoutMillis: 16_000,
    connectionCreateTimeoutMillis: 5_000
  }

  it('limits the number of connections and how long they may take', () => {
    expect(createKnexConfig(args).pool).toEqual({
      min: 0,
      max: 7,
      acquireTimeoutMillis: 16_000,
      createTimeoutMillis: 5_000
    })
  })

  it('checks the certificate of the server if there is one', () => {
    const connectionOf = (caCertificate?: string) =>
      createKnexConfig({ ...args, caCertificate }).connection
    expect(connectionOf('a certificate')).toMatchObject({
      ssl: { ca: 'a certificate', rejectUnauthorized: true }
    })
    expect(connectionOf()).toMatchObject({ ssl: undefined })
  })

  it('writes no queries into the errors of a real server', () => {
    // Anything but `false` means yes to Knex
    const compilesSql = (isDevOrTestEnv?: boolean) =>
      createKnexConfig({ ...args, isDevOrTestEnv }).compileSqlOnError
    expect(compilesSql(false)).toBe(false)
    expect(compilesSql()).toBe(false)
    expect(compilesSql(true)).toBe(true)
  })

  it.each([
    { asyncStackTraces: undefined, isDevOrTestEnv: true, traces: true },
    { asyncStackTraces: undefined, isDevOrTestEnv: false, traces: false },
    { asyncStackTraces: false, isDevOrTestEnv: true, traces: false },
    { asyncStackTraces: true, isDevOrTestEnv: false, traces: true }
  ])(
    'has async traces: $traces (asked for: $asyncStackTraces, development: $isDevOrTestEnv)',
    ({ traces, ...overrides }) => {
      const config = createKnexConfig({ ...args, ...overrides })
      expect(config.asyncStackTraces).toBe(traces)
    }
  )

  it('lets a branch have other migrations than the database, but not on a real server', () => {
    const isLenient = (isDevOrTestEnv?: boolean) =>
      createKnexConfig({ ...args, isDevOrTestEnv }).migrations
        ?.disableMigrationsListValidation
    expect(isLenient(true)).toBe(true)
    expect(isLenient()).toBe(false)
  })

  it('looks for TypeScript migrations only in a test', () => {
    const migrationsOf = (isTestEnv: boolean) =>
      createKnexConfig({ ...args, isTestEnv }).migrations
    expect(migrationsOf(true)).toMatchObject({ loadExtensions: ['.js', '.ts'] })
    expect(migrationsOf(false)).toMatchObject({
      loadExtensions: ['.js'],
      directory: ['/migrations']
    })
  })

  it('leaves the folders to a source of its own, which knex refuses otherwise', () => {
    const migrationSource = { getMigrations: async () => [] }
    const { migrations } = createKnexConfig({ ...args, migrationSource })
    expect(migrations).toMatchObject({ migrationSource })
    expect(migrations).not.toHaveProperty('directory')
    expect(migrations).not.toHaveProperty('loadExtensions')
  })

  it('sends what knex has to say to the logger', () => {
    const logger = pino({ enabled: false })
    const levels = <const>['warn', 'error', 'info', 'debug']
    const spies = levels.map((level) => vi.spyOn(logger, level))

    const { log } = createKnexConfig({ ...args, logger })
    log!.warn!('a warning')
    log!.error!('an error')
    ;(log!.deprecate as unknown as (message: string) => void)('a deprecation')
    log!.debug!('a detail')

    expect(spies.map((spy) => spy.mock.calls)).toEqual([
      [['a warning']],
      [['an error']],
      [['a deprecation']],
      [['a detail']]
    ])
  })

  it('makes a second client for the private address, if there is one', async () => {
    const publicUri = 'postgres://user:password@public/db'
    const privateUri = 'postgres://user:password@private/db'
    const clients: Knex[] = []
    try {
      const one = configureKnexClient({ postgres: { connectionUri: publicUri } }, args)
      clients.push(one.public)
      expect(getConnectionSettings(one.public).connectionString).toBe(publicUri)
      expect(one.private).toBeUndefined()

      const two = configureKnexClient(
        {
          postgres: {
            connectionUri: publicUri,
            privateConnectionUri: privateUri,
            publicTlsCertificate: 'a certificate'
          }
        },
        args
      )
      clients.push(two.public, two.private!)
      expect(getConnectionSettings(two.public).connectionString).toBe(publicUri)
      expect(getConnectionSettings(two.private!)).toMatchObject({
        connectionString: privateUri,
        ssl: { ca: 'a certificate' }
      })
    } finally {
      await Promise.all(clients.map((client) => client.destroy()))
    }
  })
})

describe('obfuscateConnectionString', () => {
  it('hides the password and nothing else', () => {
    expect(
      obfuscateConnectionString('postgres://user:pa%40ss@host:5432/db?ssl=true')
    ).toBe('postgres://user:****@host:5432/db?ssl=true')
  })
})
