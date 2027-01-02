import { ForbiddenError, UnauthorizedError } from '@/modules/shared/errors'
import type { AuthPipelineFunction } from '@/modules/shared/authz'
import { authFailed, authSuccess } from '@/modules/shared/authz'
import type { BaseError } from '@/modules/shared/errors'
import {
  authMiddlewareCreator,
  compressionMiddlewareFactory,
  createAuthContextFromToken,
  determineClientIpAddressMiddleware,
  getTokenFromRequest,
  requestBodyParsingMiddlewareFactory,
  setContentSecurityPolicyHeaderMiddleware
} from '@/modules/shared/middleware'
import { expect } from 'chai'
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express'
import express from 'express'
import request from 'supertest'

describe('Middleware @shared', () => {
  const showError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err)
    res.status(400).json({ error: err.message })
  }
  const appWith = (middleware: RequestHandler, answer: RequestHandler) =>
    request(express().use(middleware, answer).use(showError))

  describe('for the rights of a request', () => {
    const answerTo = async (step: AuthPipelineFunction) =>
      await appWith(authMiddlewareCreator([step]), (_req, res) => {
        res.json('allowed')
      }).get('/')

    it('lets through who has them', async () => {
      const { status, body } = await answerTo(async ({ context }) =>
        authSuccess(context)
      )
      expect([status, body]).to.deep.equal([200, 'allowed'])
    })

    const cases: [string, BaseError | null, number, string][] = [
      ['who is not known', new UnauthorizedError('Who?'), 401, 'Who?'],
      ['who may not do it', new ForbiddenError('No'), 403, 'No'],
      ['a failure without a reason', null, 500, 'Unknown AuthZ error']
    ]
    for (const [who, error, expectedStatus, message] of cases) {
      it(`stops ${who}`, async () => {
        const { status, body } = await answerTo(async ({ context }) =>
          authFailed(context, error)
        )
        expect([status, body]).to.deep.equal([expectedStatus, { error: message }])
      })
    }
  })

  describe('for the token of a request', () => {
    it('takes it from the header, then from the cookie, then from the address', () => {
      const token = (req: Partial<Request>) => getTokenFromRequest(req as Request)
      const query = { embedToken: 'query' }
      const cookies = { authn: 'Bearer cookie' }
      const headers = { authorization: 'Bearer header' }
      expect(token({ headers, cookies, query })).to.equal('header')
      expect(token({ headers: {}, cookies, query })).to.equal('cookie')
      expect(token({ headers: {}, query })).to.equal('query')
      expect(token({ headers: {} })).to.equal(null)
      expect(getTokenFromRequest(null)).to.equal(null)
    })

    it('reports a check that fails', async () => {
      const error = new Error('no database')
      const context = await createAuthContextFromToken('token', () =>
        Promise.reject(error)
      )
      expect(context).to.deep.equal({ auth: false, err: error })
    })
  })

  describe('for the address of a client', () => {
    const cases: [string, string, string | undefined][] = [
      ['hides the last part of an address', '203.0.113.7', '203.0.113.255'],
      ['keeps a long address', '2001:db8::1', '2001:db8::1'],
      ['keeps what is no address', 'unknown', 'unknown'],
      ['skips an address of the own network', '192.168.1.5', undefined]
    ]
    for (const [what, address, expected] of cases) {
      it(what, async () => {
        const { body } = await appWith(
          determineClientIpAddressMiddleware,
          (req, res) => {
            res.json({ ip: req.headers['x-speckle-client-ip'] })
          }
        )
          .get('/')
          .set('x-real-ip', address)
        expect(body.ip).to.equal(expected)
      })
    }
  })

  describe('for the body of a request', () => {
    const post = (path: string, body: string) =>
      appWith(
        requestBodyParsingMiddlewareFactory({ maximumRequestBodySizeMb: 1 }),
        (req, res) => {
          res.json({ raw: Buffer.isBuffer(req.body), body: req.body.toString() })
        }
      )
        .post(path)
        .type('json')
        .send(body)

    it('reads JSON', async () => {
      const { body } = await post('/', '["text"]')
      expect(body).to.deep.equal({ raw: false, body: 'text' })
    })

    it('leaves it as it is where a signature is checked', async () => {
      const { body } = await post('/api/thirdparty/gendo/projects', '["text"]')
      expect(body).to.deep.equal({ raw: true, body: '["text"]' })
    })

    it('reports what is broken or too long', async () => {
      for (const [text, reason] of [
        ['{', 'JSON'],
        [`["${'x'.repeat(1024 * 1024)}"]`, 'too large']
      ]) {
        const { status, body } = await post('/', text)
        expect(status).to.equal(400)
        expect(body.error).to.include('Invalid request body').and.to.include(reason)
      }
    })

    it('reports what it did not expect', async () => {
      const errors: unknown[] = []
      const parse = requestBodyParsingMiddlewareFactory({ maximumRequestBodySizeMb: 1 })
      await parse({} as Request, {} as Response, (e) => errors.push(e))
      expect(errors).to.have.length(1)
      expect(errors[0])
        .to.be.instanceOf(Error)
        .with.property('message')
        .that.includes('Error unexpectedly encountered')
    })
  })

  describe('for an answer', () => {
    it('makes it smaller only when that is on', async () => {
      for (const isCompressionEnabled of [true, false]) {
        const { headers, text } = await appWith(
          compressionMiddlewareFactory({ isCompressionEnabled }),
          (_req, res) => {
            res.type('text').send('x'.repeat(5000))
          }
        ).get('/')
        expect(text).to.have.length(5000)
        expect(headers['content-encoding']).to.equal(
          isCompressionEnabled ? 'gzip' : undefined
        )
      }
    })

    it('forbids other pages to show it in a frame, unless it was sent already', async () => {
      const { headers } = await appWith(
        setContentSecurityPolicyHeaderMiddleware,
        (_req, res) => {
          res.end()
        }
      ).get('/')
      expect(headers['content-security-policy']).to.equal("frame-ancestors 'none'")

      const calls: unknown[][] = []
      const sent = { headersSent: true } as Response
      setContentSecurityPolicyHeaderMiddleware({} as Request, sent, (...args) => {
        calls.push(args)
      })
      expect(calls).to.deep.equal([[]])
    })
  })
})
