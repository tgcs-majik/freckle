import { randomUUID } from 'crypto'
import { knex } from 'knex'

// the Postgres of docker-compose-deps.yml
const postgresUrl = 'postgres://speckle:speckle@127.0.0.1'

/** Makes a database of its own for a test */
export const createDatabase = async (statements: string[] = []) => {
  const name = `monitor_test_${randomUUID().replaceAll('-', '')}`
  const url = `${postgresUrl}/${name}`
  const admin = knex({ client: 'pg', connection: `${postgresUrl}/speckle` })
  await admin.raw(`CREATE DATABASE ${name}`)
  const db = knex({ client: 'pg', connection: url })
  const remove = async () => {
    await admin.raw(`DROP DATABASE ${name} WITH (FORCE)`)
    await admin.destroy()
  }
  try {
    for (const statement of statements) await db.raw(statement)
  } catch (err) {
    await remove()
    throw err
  } finally {
    await db.destroy()
  }
  return { name, url, remove }
}
