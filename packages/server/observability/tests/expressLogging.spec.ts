import {
  DetermineRequestIdMiddleware,
  LoggingExpressMiddleware,
  REQUEST_ID_HEADER
} from '@/observability/components/express/expressLogging'
import { defaultErrorHandler } from '@/modules/core/rest/defaultErrorHandler'
import { BadRequestError, EnvironmentResourceError } from '@/modules/shared/errors'
import { expect } from 'chai'
import express from 'express'
import type { IncomingMessage } from 'http'
import { symbols } from 'pino'
import request from 'supertest'

type LogLine = {
  level: string
  msg: string
  requestPath: string
  requestStatus: string
  err?: { message: string }
  req: { headers: Record<string, string> }
  [key: string]: unknown
}

describe('Log of the requests @observability', () => {
  let lines: LogLine[] = []

  // The tests hide the logs of everything but "test", so the logger says that it is that
  const logger = LoggingExpressMiddleware.logger as unknown as Record<
    string | symbol,
    unknown
  >
  before(() => {
    logger.bindings = () => ({ component: 'test' })
    logger[symbols.streamSym] = {
      write: (line: string) => lines.push(JSON.parse(line) as LogLine)
    }
  })
  after(() => {
    delete logger.bindings
    delete logger[symbols.streamSym]
  })
  beforeEach(() => {
    lines = []
  })

  const app = express()
  app.use(DetermineRequestIdMiddleware)
  app.use(LoggingExpressMiddleware)
  app.get(['/', '/good', '/metrics'], (req, res) => {
    req.context = { auth: true, userId: 'ann' }
    res.cookie('session', 'secret').set('x-answer', 'yes').send('ok')
  })
  app.get('/moved', (_req, res) => res.redirect('/good'))
  app.get('/wrong', () => {
    throw new BadRequestError('The request is wrong')
  })
  app.get('/broken', () => {
    throw new EnvironmentResourceError('The mail server is gone')
  })
  app.get('/failed', (_req, res) => res.status(503).end())
  app.get('/cut', (req, res) => {
    req.context = { auth: false, err: new Error('Wrong') }
    res.emit('error', new Error('write EPIPE'))
    res.end()
  })
  app.get('/never', () => {})
  app.use(defaultErrorHandler)

  const answered = (path: string) => {
    const [line, ...more] = lines.filter((line) => 'requestStatus' in line)
    expect(more).to.be.empty
    expect(line.requestPath).to.equal(path)
    return line
  }

  it('tells what was asked and answered, without secrets', async () => {
    await request(app)
      .get('/good?code=secret&state=secret&page=2')
      .set({ authorization: 'secret', cookie: 'secret', 'cf-ipcountry': 'AU' })

    expect(lines[0]).to.deep.include({
      level: 'info',
      msg: '{requestPath} request received',
      requestPath: '/good',
      country: 'AU'
    })
    const line = answered('/good')
    expect(line).to.deep.include({
      level: 'info',
      requestStatus: 'completed',
      country: 'AU'
    })
    expect(line.req).to.deep.include({
      method: 'GET',
      path: '/good',
      pathParameters: { code: '******', state: '******', page: '2' }
    })
    expect(line.res).to.deep.include({ statusCode: 200, userId: 'ann' })
    expect(line.res).to.have.nested.property('headers.x-answer', 'yes')
    expect(JSON.stringify(lines)).not.to.include('secret')
  })

  it('has a word for the address without a path', async () => {
    await request(app).get('/')
    expect(answered('unknown').requestStatus).to.equal('completed')
  })

  it('tells about redirections', async () => {
    await request(app).get('/moved')
    expect(answered('/moved').level).to.equal('info')
  })

  it('leaves out requests that come all the time', async () => {
    await request(app).get('/metrics')
    expect(lines).to.be.empty
  })

  it('tells what was wrong with a request', async () => {
    await request(app).get('/wrong')

    const line = answered('/wrong')
    expect(line).to.include({ level: 'info', requestStatus: 'errored' })
    expect(line.err?.message).to.equal('The request is wrong')
  })

  it('tells why the server failed', async () => {
    await request(app).get('/broken')

    const line = answered('/broken')
    expect(line).to.include({ level: 'error', requestStatus: 'failed' })
    expect(line.err?.message).to.equal('The mail server is gone')
  })

  it('tells that an answer could not be sent', async () => {
    await request(app).get('/cut')
    expect(answered('/cut').err?.message).to.equal('write EPIPE')
  })

  it('tells that the server failed when nobody knows why', async () => {
    await request(app).get('/failed')
    expect(answered('/failed').err?.message).to.equal('failed with status code 503')
  })

  it('tells that nobody waited for the answer', async () => {
    await request(app)
      .get('/never')
      .timeout(100)
      .catch(() => {})
    while (lines.length < 2) await new Promise((resolve) => setTimeout(resolve, 5))

    expect(answered('/never').requestStatus).to.equal('aborted')
  })

  describe('has an id for each request', () => {
    it('that is the one of the request', async () => {
      const res = await request(app).get('/good').set(REQUEST_ID_HEADER, 'mine')

      expect(res.headers[REQUEST_ID_HEADER]).to.equal('mine')
      expect(answered('/good').req).to.include({ id: 'mine' })
    })

    it('that is new if the request has none', async () => {
      const ids = await Promise.all(
        [1, 2].map(async () => {
          const { headers } = await request(app).get('/')
          return headers[REQUEST_ID_HEADER] as string
        })
      )
      expect(ids[0]).to.match(/^[\da-f-]{36}$/)
      expect(ids[1]).not.to.equal(ids[0])
    })

    it('that is the first of many', () => {
      const idOf = (...given: string[]) => {
        const req = { headers: { [REQUEST_ID_HEADER]: given } }
        DetermineRequestIdMiddleware(
          req as unknown as IncomingMessage,
          { setHeader: () => {} } as unknown as express.Response,
          () => {}
        )
        return req.headers[REQUEST_ID_HEADER]
      }
      expect(idOf('one', 'two')).to.equal('one')
      expect(idOf()).to.match(/^[\da-f-]{36}$/)
    })
  })
})
