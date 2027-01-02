import { getDbClients } from '@/clients/knex.js'
import { main } from '@/controller/daemon.js'
import { randomUUID } from 'crypto'
import fs from 'fs'
import { Server } from 'http'
import pg from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// the Postgres of docker-compose-deps.yml
const postgresUrl = 'postgres://speckle:speckle@127.0.0.1'
const database = `import_test_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Client(`${postgresUrl}/speckle`)
const db = new pg.Client(`${postgresUrl}/${database}`)
let worker: Promise<void>

beforeAll(async () => {
  await admin.connect()
  await admin.query(`CREATE DATABASE ${database}`)
  await db.connect()
  await db.query(`CREATE TABLE file_uploads (
    "id" text, "streamId" text, "branchName" text, "userId" text, "fileName" text,
    "fileType" text, "fileSize" int, "uploadComplete" boolean, "convertedStatus" int,
    "convertedLastUpdate" timestamptz, "convertedMessage" varchar(255), "convertedCommitId" text
  )`)
  vi.stubEnv('PG_CONNECTION_STRING', `${postgresUrl}/${database}`)
  // no metrics, so that two runs do not need the same port
  vi.spyOn(Server.prototype, 'listen').mockReturnThis()
  vi.spyOn(process, 'exit').mockReturnValue(undefined as never)
  // the worker cleans up in folders that another worker on this computer can use
  vi.spyOn(fs, 'rmSync').mockReturnValue()
  vi.spyOn(fs, 'unlinkSync').mockReturnValue()
  worker = main()
})
afterAll(async () => {
  process.emit('SIGTERM')
  await worker
  for (const client of Object.values(await getDbClients()))
    await client.public.destroy()
  await db.end()
  await admin.query(`DROP DATABASE ${database} WITH (FORCE)`)
  await admin.end()
})

it('tells the server about a file, whatever the name of its model is', async () => {
  const model = `Nick's "model"; SELECT 1 -- $1 ?`
  await db.query('LISTEN file_import_started; LISTEN file_import_update')
  const messages: (string | undefined)[][] = []
  db.on('notification', ({ channel, payload }) => messages.push([channel, payload]))

  await db.query(
    `INSERT INTO file_uploads ("id", "streamId", "branchName", "fileType", "uploadComplete", "convertedStatus")
     VALUES ('file', 'project', $1, 'other', true, 0)`,
    [model]
  )

  await vi.waitFor(
    () =>
      expect(messages).toEqual([
        ['file_import_started', 'file:::project::::::'],
        ['file_import_update', `file:::project:::${model}:::0`]
      ]),
    { timeout: 4000 }
  )
})
