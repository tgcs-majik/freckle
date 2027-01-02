import { loggingExpressMiddleware } from '@/observability/expressLogging.js'
import { errorHandler } from '@/utils/errorHandler.js'
import { once } from 'events'
import express from 'express'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Line = { level: number; req: { id: string; headers: Record<string, string> } }
const lines = vi.hoisted((): Line[] => [])
vi.mock('@/observability/logging.js', async () => {
  const { pino } = await import('pino')
  const write = (line: string) => void lines.push(JSON.parse(line) as Line)
  return { logger: pino({ level: 'debug' }, { write }) }
})

const app = express()
app.use(loggingExpressMiddleware)
app.get('/status/:status', (req, res) => void res.sendStatus(Number(req.params.status)))
app.get('/error', () => {
  throw new Error('what went wrong')
})
app.get('/text', () => {
  throw 'a text' // eslint-disable-line @typescript-eslint/only-throw-error
})
app.use(errorHandler)
const server = createServer(app)
let url: string

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => void server.close())
beforeEach(() => {
  lines.length = 0
})

// one after the other, because they share the log and the settings of the app
describe.sequential('the log of requests', () => {
  const levels = [
    { status: 200, level: 20 },
    { status: 404, level: 30 },
    { status: 500, level: 50 }
  ]
  it.each(levels)('writes status $status with level $level', async (params) => {
    await fetch(`${url}/status/${params.status}`)
    expect(lines.map(({ level }) => level)).toEqual([params.level])
  })

  it('does not write redirects', async () => {
    await fetch(`${url}/status/304`)
    expect(lines).toEqual([])
  })

  it('uses the id of the request, or makes one', async () => {
    await fetch(`${url}/status/200`, { headers: { 'x-request-id': 'mine' } })
    await fetch(`${url}/status/200`)
    expect(lines.map(({ req }) => req.id)).toEqual([
      'mine',
      expect.stringMatching(/^[0-9a-f-]{36}$/)
    ])
  })

  it('leaves out what can be secret', async () => {
    await fetch(`${url}/status/200?code=secret1&state=secret2&page=3`, {
      headers: { authorization: 'secret3', cookie: 'secret4', 'x-other': 'shown' }
    })
    expect(lines[0].req).toMatchObject({
      method: 'GET',
      path: '/status/200',
      pathParameters: { code: '******', state: '******', page: '3' },
      headers: { 'x-other': 'shown' }
    })
    expect(JSON.stringify(lines)).not.toContain('secret')
  })
})

describe.sequential('the answer to an error', () => {
  const answer = async (path: string): Promise<unknown[]> => {
    const response = await fetch(`${url}${path}`)
    expect(response.headers.get('content-type')).toContain('application/json')
    return [response.status, (await response.json()) as unknown]
  }

  it('has the message of the error', async () => {
    expect(await answer('/error')).toEqual([500, { message: 'what went wrong' }])
  })

  it('has a general message when there is none', async () => {
    expect(await answer('/text')).toEqual([500, { message: 'Internal Server Error' }])
  })

  it('has the whole error during development', async () => {
    app.set('env', 'development')
    expect(await answer('/text')).toEqual([500, 'a text'])
    app.set('env', 'test')
  })
})
