import { packageRoot } from '@/bootstrap'
import { db } from '@/db/knex'
import sendActivities from '@/modules/cli/commands/activities/send'
import monitor from '@/modules/cli/commands/bull/monitor'
import consumeTestMessages from '@/modules/cli/commands/bull/test-consume'
import pushTestMessage from '@/modules/cli/commands/bull/test-push'
import createMigration from '@/modules/cli/commands/db/migrate/create'
import seedCommits from '@/modules/cli/commands/db/seed/commits'
import seedUsers from '@/modules/cli/commands/db/seed/users'
import introspect from '@/modules/cli/commands/graphql/introspect'
import cloneStream from '@/modules/cli/commands/stream/clone'
import generateKeyPair from '@/modules/cli/commands/test/generate-key-pair'
import testMeta from '@/modules/cli/commands/test/test-meta'
import { ServerAcl, StreamAcl, StreamCommits, Users } from '@/modules/core/dbSchema'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import {
  contentOf,
  createProjectWithContent,
  readProject
} from '@/modules/core/tests/helpers/projectContent'
import { initializeConsumption } from '@/modules/notifications'
import { NotificationType } from '@/modules/notifications/helpers/types'
import {
  getQueue,
  NOTIFICATIONS_QUEUE,
  shutdownQueue
} from '@/modules/notifications/services/queue'
import { expectToThrow } from '@/test/assertionHelper'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { beforeEachContext, truncateTables } from '@/test/hooks'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { retry, Roles } from '@speckle/shared'
import type { Job } from 'bull'
import { expect } from 'chai'
import cryptoRandomString from 'crypto-random-string'
import _sodium from 'libsodium-wrappers'
import fs from 'node:fs/promises'
import { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

/** What the command for it sends */
type TestMessage = { data: { text: string; error: boolean } }

describe('The commands of the command line tool @cli', () => {
  const args = { _: [], $0: '' }
  const author = buildBasicTestUser()
  const stranger = buildBasicTestUser()

  before(async () => {
    await beforeEachContext()
    await createTestUser(author)
    await createTestUser(stranger)
  })

  describe('for made-up data', () => {
    const countUsers = async () =>
      Number(
        (
          await db(Users.name)
            .innerJoin(ServerAcl.name, ServerAcl.col.userId, Users.col.id)
            .where(ServerAcl.col.role, Roles.Server.User)
            .count()
        )[0].count
      )

    it('adds users, some at a time', async () => {
      const before = await countUsers()
      await seedUsers.handler({ ...args, count: 5, batchsize: 2 })
      expect(await countUsers()).to.equal(before + 5)
    })

    it('stops if users cannot be added', async () => {
      const before = await countUsers()
      await db.raw(
        'alter table users add constraint no_more check (company is null) not valid'
      )
      try {
        await expectToThrow(() =>
          seedUsers.handler({ ...args, count: 1, batchsize: 2 })
        )
      } finally {
        await db.raw('alter table users drop constraint no_more')
      }
      expect(await countUsers()).to.equal(before)
    })

    it('adds versions where their author may do that', async () => {
      const own = await createTestStream(
        buildBasicTestProject({ isPublic: false }),
        author
      )
      const open = await createTestStream(
        buildBasicTestProject({ isPublic: true }),
        author
      )
      const seed = (authorId: string, streamId: string) =>
        seedCommits.handler({ ...args, authorId, streamId, count: 2 })
      const countIn = async (streamId: string) =>
        (await db(StreamCommits.name).where({ streamId })).length

      await seed(author.id, own.id)
      expect(await countIn(own.id)).to.equal(2)
      await seed(stranger.id, open.id)
      expect(await countIn(open.id)).to.equal(2)

      for (const [authorId, streamId, reason] of [
        ['nobody', own.id, 'User with ID nobody not found'],
        [author.id, 'nothing', 'Stream with ID nothing not found'],
        [stranger.id, own.id, 'does not have access']
      ]) {
        const { message } = await expectToThrow(() => seed(authorId, streamId))
        expect(message).to.include(reason)
      }
      expect(await countIn(own.id)).to.equal(2)
    })
  })

  it('copies a project to another user', async () => {
    const owner = await createTestUser()
    const source = await createProjectWithContent(author)
    await cloneStream.handler({
      ...args,
      sourceStreamId: source.id,
      targetUserId: owner.id
    })

    const [copy, ...others] = await db(StreamAcl.name).where({ userId: owner.id })
    expect(others).to.deep.equal([])
    expect(copy).to.include({ role: Roles.Stream.Owner })
    expect(copy.resourceId).to.not.equal(source.id)
    expect(contentOf(await readProject(copy.resourceId, owner))).to.deep.equal(
      contentOf(await readProject(source.id, author))
    )
  })

  describe('for files', () => {
    let directory: string

    before(async () => {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-'))
    })

    after(async () => {
      await fs.rm(directory, { recursive: true })
    })

    it('writes the schema of the API', async () => {
      const file = path.join(directory, 'schema.graphql')
      const other = path.join(directory, 'other.graphql')
      await introspect.handler({ ...args, file })
      await introspect.handler({ ...args, file: path.relative(process.cwd(), other) })

      const schema = await fs.readFile(file, 'utf-8')
      expect(schema).to.include('type Query {')
      expect(await fs.readFile(other, 'utf-8')).to.equal(schema)
    })

    it('starts a migration, for a module that can be new', async () => {
      const module = `cli-${cryptoRandomString({ length: 8 })}`
      const moduleDirectory = path.join(packageRoot, 'modules', module)
      const create = (name: string, module: string) =>
        createMigration.handler({ ...args, name, module })
      try {
        await create('first', module)
        await create('second', module)
        const files = await fs.readdir(path.join(moduleDirectory, 'migrations'))
        expect(files.map((file) => file.replace(/^\d+/, '')).sort()).to.deep.equal([
          '_first.ts',
          '_second.ts'
        ])
      } finally {
        await fs.rm(moduleDirectory, { recursive: true })
      }

      const { message } = await expectToThrow(() => create('third', 'index.ts'))
      expect(message).to.include('is not accessible')
    })
  })

  describe('for notifications', () => {
    // The commands make their own queues, so that of the server has to wait
    before(async () => {
      await shutdownQueue()
    })

    after(async () => {
      await initializeConsumption()
    })

    it('tells who was busy in the last days', async () => {
      await createTestStream(buildBasicTestProject(), author)
      await sendActivities.handler({ ...args, days: 7 })

      const queue = getQueue()
      const jobs = await queue.getWaiting()
      const digest = jobs.find((job) => job.data.targetUserId === author.id)
      expect(digest?.data.type).to.equal(NotificationType.ActivityDigest)
      const { start, end } = digest!.data.data
      const days = (Date.parse(end) - Date.parse(start)) / (24 * 60 * 60 * 1000)
      expect(days).to.be.closeTo(7, 0.1)

      await queue.empty()
      await queue.close()
    })

    it('sends messages, and takes them', async () => {
      const text = cryptoRandomString({ length: 10 })
      for (const error of [false, true]) {
        await pushTestMessage.handler({ ...args, message: text, error })
        await shutdownQueue()
      }

      // It goes on for ever
      void consumeTestMessages.handler(args)
      await retry(
        async () => {
          const queue = getQueue()
          const [done, failed] = await Promise.all([
            queue.getCompleted(),
            queue.getFailed()
          ])
          const errorsOf = (jobs: Job<TestMessage>[]) =>
            jobs
              .map(({ data }) => data.data)
              .filter((message) => message.text === text)
              .map(({ error }) => error)
          expect(errorsOf(done)).to.deep.equal([false])
          expect(errorsOf(failed)).to.deep.equal([true])
        },
        50,
        100
      )
      await shutdownQueue()
    })

    it('shows the queues', async () => {
      // The command has a fixed port, and never ends
      const { listen } = Server.prototype
      const started = new Promise<Server>((resolve) => {
        Server.prototype.listen = function (
          this: Server,
          _port: number,
          onListening: () => void
        ) {
          Server.prototype.listen = listen
          return listen.call(this, 0, () => {
            onListening()
            resolve(this)
          })
        } as unknown as typeof listen
      })
      void monitor.handler({ ...args, testQueueId: 'another-queue' })

      const server = await started
      const { port } = server.address() as AddressInfo
      const res = await fetch(`http://127.0.0.1:${port}/api/queues`)
      const { queues } = (await res.json()) as { queues: { name: string }[] }
      expect(queues.map(({ name }) => name)).to.deep.equal([
        NOTIFICATIONS_QUEUE,
        'another-queue'
      ])
      server.closeAllConnections()
      server.close()
    })
  })

  describe('for trying things out', () => {
    it('makes a pair of keys that belong together', async () => {
      const { log } = console
      const logged: unknown[][] = []
      console.log = (...args) => logged.push(args)
      try {
        await generateKeyPair.handler(args)
      } finally {
        console.log = log
      }

      const keys = logged.at(-1)![1] as Record<'publicKey' | 'privateKey', string>
      const publicKey = Buffer.from(keys.publicKey, 'base64')
      const sealed = _sodium.crypto_box_seal('secret', publicKey)
      const opened = _sodium.crypto_box_seal_open(
        sealed,
        publicKey,
        Buffer.from(keys.privateKey, 'base64')
      )
      expect(Buffer.from(opened).toString()).to.equal('secret')
    })

    it('keeps values with a user, if there are users', async () => {
      await testMeta.handler(args)
      const saved = await db(Users.meta.name).select('key', 'value').orderBy('key')
      expect(saved).to.deep.equal([
        { key: 'foo', value: false },
        { key: 'foo', value: { a: 123 } }
      ])

      await truncateTables([Users.name])
      await testMeta.handler(args)
      expect(await db(Users.meta.name)).to.deep.equal([])
    })
  })
})
