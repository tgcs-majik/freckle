import { defaultErrorHandler } from '@/modules/core/rest/defaultErrorHandler'
import { BadRequestError } from '@/modules/shared/errors'
import { expect } from 'chai'
import type { ErrorRequestHandler } from 'express'
import express from 'express'
import session from 'express-session'
import request from 'supertest'

describe('The last error handler @core', () => {
  /** Takes some time, as Redis does */
  class Store extends session.MemoryStore {
    set(...args: Parameters<session.MemoryStore['set']>) {
      setTimeout(() => super.set(...args), 20)
    }
  }

  const app = express()
  // Holds the end of an answer back until the session is stored
  app.use(
    session({
      store: new Store(),
      secret: 'secret',
      resave: false,
      saveUninitialized: true
    })
  )
  app.get('/wrong', () => {
    throw new BadRequestError('The reason')
  })
  app.get('/broken', () => {
    throw new TypeError('The reason')
  })
  app.get('/late', (_req, res) => {
    res.write('The first part')
    throw new BadRequestError('The reason')
  })
  app.get('/status/:status', ({ params }) => {
    const status = Number(params.status)
    throw Object.assign(new Error('The reason'), { expose: true, status })
  })
  app.use(defaultErrorHandler)
  const passedOn: Error[] = []
  app.use(((err, _req, _res, next) => {
    passedOn.push(err)
    next(err)
  }) as ErrorRequestHandler)

  it('sends the whole answer', async () => {
    const res = await request(app).get('/wrong')
    expect(res.status).to.equal(400)
    expect(res.body.error).to.include({
      message: 'The reason',
      code: BadRequestError.code
    })
  })

  it('says that an unexpected error is not the fault of the request', async () => {
    const res = await request(app).get('/broken')
    expect(res.status).to.equal(500)
    expect(res.body.error).to.include({ message: 'The reason', code: 'TypeError' })
  })

  it('takes the status from an error only if it blames the request', async () => {
    for (const [given, status] of [
      [418, 418],
      [204, 500],
      [1000, 500]
    ]) {
      const res = await request(app).get(`/status/${given}`)
      expect(res.status).to.equal(status)
      expect(res.body.error.message).to.equal('The reason')
    }
  })

  it('cuts an answer that had begun, so nobody takes it for complete', async () => {
    const error = await request(app)
      .get('/late')
      .then(
        () => null,
        (e: Error) => e
      )
    expect(error?.message).to.equal('aborted')
    expect(passedOn.map((e) => e.message)).to.deep.equal(['The reason'])
  })
})
