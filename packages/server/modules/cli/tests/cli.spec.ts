import { packageRoot } from '@/bootstrap'
import { config, db } from '@/db/knex'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import type { Knex } from 'knex'
import knex from 'knex'
import { execFile } from 'node:child_process'

/** Each command gets a process of its own, as in real life, and a database of its own */
describe('The command line tool @cli', () => {
  const name = `cli_test_${cryptoRandomString({ length: 8 })}`
  const { connectionString } = config.connection as Knex.PgConnectionConfig
  const url = new URL(connectionString!)
  url.pathname = name
  const address = url.password
    ? {
        POSTGRES_URL: url.host,
        POSTGRES_USER: decodeURIComponent(url.username),
        POSTGRES_PASSWORD: decodeURIComponent(url.password),
        POSTGRES_DB: name
      }
    : { POSTGRES_URL: url.toString() }
  let ownDb: Knex

  before(async () => {
    await db.raw('create database ??', [name])
    ownDb = knex({ client: 'pg', connection: url.toString() })
  })

  after(async () => {
    await ownDb.destroy()
    await db.raw('drop database ?? with (force)', [name])
  })

  const run = (command: string, env: NodeJS.ProcessEnv = {}) =>
    new Promise<{ failed: boolean; output: string }>((resolve) => {
      execFile(
        'yarn',
        [
          'tsx',
          '--import=./esmLoader.js',
          './modules/cli/index.ts',
          ...command.split(' ').filter(Boolean)
        ],
        {
          cwd: packageRoot,
          env: {
            ...process.env,
            TSX: 'true',
            LOG_LEVEL: 'info',
            LOG_FILTER: 'cli',
            ...address,
            // The commands load the server as CommonJS. Lines measured there do not fit
            // those of the tests, and would make covered code look uncovered
            NODE_V8_COVERAGE: '',
            ...env
          }
        },
        (error, stdout, stderr) => resolve({ failed: !!error, output: stdout + stderr })
      )
    })

  const succeed = async (command: string) => {
    const { failed, output } = await run(command)
    expect(failed, output).to.equal(false)
  }

  const countMigrations = async () =>
    (await ownDb('knex_migrations').select('name')).length

  it('tells what it can do', async () => {
    const [empty, help] = await Promise.all([run(''), run('db --help')])
    expect(empty.failed).to.equal(true)
    expect(empty.output).to.include('yarn cli stream')
    expect(empty.output).to.include('Not enough non-option arguments')
    expect(help.failed).to.equal(false)
    for (const command of ['migrate', 'purge-test-dbs', 'seed']) {
      expect(help.output).to.include(`yarn cli db ${command}`)
    }
  })

  it('brings a database up to date, step by step or at once', async () => {
    await succeed('db migrate up')
    expect(await countMigrations()).to.equal(1)

    await succeed('db migrate latest --beforeAll')
    expect(await countMigrations()).to.be.greaterThan(100)
  })

  it('takes changes back, where it is told to', async () => {
    const all = await countMigrations()
    await succeed('db migrate down')
    expect(await countMigrations()).to.equal(all - 1)
    await succeed('db migrate down 2 --regionKey main')
    expect(await countMigrations()).to.equal(all - 3)

    await succeed('db migrate latest --regionKey elsewhere')
    expect(await countMigrations()).to.equal(all - 3)
    await succeed('db migrate latest --regionKey elsewhere,main')
    expect(await countMigrations()).to.equal(all)

    await succeed('db migrate rollback')
    expect(await countMigrations()).to.equal(0)
  })

  it('empties a database, but only one for tests', async () => {
    const countTables = async () =>
      (await ownDb('information_schema.tables').where('table_schema', 'public')).length
    await succeed('db migrate up')
    const before = await countTables()
    expect(before).to.be.greaterThan(0)

    const refused = await run('db purge-test-dbs', { NODE_ENV: 'development' })
    expect(refused.failed).to.equal(true)
    expect(refused.output).to.include('You should only ever run this w/ NODE_ENV=test')
    expect(await countTables()).to.equal(before)

    await succeed('db purge-test-dbs')
    expect(await countTables()).to.equal(0)
  })

  it('reports what went wrong', async () => {
    await ownDb.raw('create view not_a_table as select 1')
    const { failed, output } = await run('db purge-test-dbs')
    expect(failed).to.equal(true)
    expect(output).to.include('Failed to purge test DB main')
    expect(output).to.include('Specify --help for available options')
  })
})
