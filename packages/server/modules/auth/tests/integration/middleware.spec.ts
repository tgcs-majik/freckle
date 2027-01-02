import {
  finalizeAuthMiddlewareFactory,
  moveAuthParamsToSessionMiddlewareFactory
} from '@/modules/auth/middleware'
import { UserInputError } from '@/modules/core/errors/userinput'
import { getFrontendOrigin } from '@/modules/shared/helpers/envHelper'
import type { Logger } from '@/observability/logging'
import { expect } from 'chai'
import type { RequestHandler } from 'express'
import express from 'express'
import session from 'express-session'
import { omit } from 'lodash-es'
import request from 'supertest'

describe('The way through a sign-in @auth', () => {
  it('keeps what the address says for later', async () => {
    const app = express()
    app.use(session({ secret: 'secret', resave: false, saveUninitialized: false }))
    app.get('/', moveAuthParamsToSessionMiddlewareFactory(), (req, res) => {
      res.json(omit(req.session, 'cookie'))
    })
    const kept = async (query: string) =>
      (await request(app).get(`/?${query}`)).body as object

    expect(await kept('challenge=a')).to.deep.equal({ challenge: 'a' })
    expect(await kept('challenge=a&token=b&newsletter=true')).to.deep.equal({
      challenge: 'a',
      token: 'b',
      newsletterConsent: true
    })
    expect(await kept('challenge=a&inviteId=c')).to.include({ token: 'c' })
    // a list instead of a text
    expect(await kept('challenge=a&challenge=b&token=c&token=d')).to.deep.equal({})

    await request(app)
      .get('/?token=b')
      .expect(400, 'Invalid request: no challenge detected.')
  })

  describe('ends', () => {
    let endedSessions: number

    beforeEach(() => {
      endedSessions = 0
    })

    /** The last step, after other steps that prepared the request */
    const finalize = async (...before: RequestHandler[]) => {
      const logged: string[] = []
      const log = (level: string) => () => logged.push(level)
      const app = express()
      app.use((req, _res, next) => {
        req.log = {
          debug: log('debug'),
          info: log('info'),
          error: log('error')
        } as unknown as Logger
        next()
      })
      const events: unknown[] = []
      app.get(
        '/',
        ...before,
        finalizeAuthMiddlewareFactory({
          createAuthorizationCode: async ({ userId, challenge }) => {
            if (userId === 'wrong') throw new UserInputError('The input is wrong')
            // eslint-disable-next-line @typescript-eslint/only-throw-error
            if (userId === 'broken') throw 'broken'
            return `${userId}-${challenge}`
          },
          getUser: async () => {
            throw new Error('Nobody asks for the user')
          },
          emitEvent: async (event) => void events.push(event)
        })
      )
      return { res: await request(app).get('/'), logged, events }
    }
    const signIn =
      (id: string, more: object = {}): RequestHandler =>
      (req, _res, next) => {
        Object.assign(req, {
          user: { id, email: 'a@b.c', ...more },
          session: {
            challenge: 'challenge',
            destroy: () => endedSessions++
          }
        })
        next()
      }

    it('at the web app, with a code for it', async () => {
      const { res, events } = await finalize(signIn('ann'))
      expect(res.status).to.equal(302)
      expect(res.headers.location).to.equal(
        `${getFrontendOrigin()}/?access_code=ann-challenge`
      )
      expect(events).to.have.length(1)
      expect(events[0]).to.have.deep.property('payload', {
        userId: 'ann',
        isNewUser: false
      })
      expect(endedSessions).to.equal(1)
    })

    it('where the step before wanted, and tells about a new user', async () => {
      const { res } = await finalize(
        signIn('ann', { isNewUser: true }),
        (req, _, next) => {
          req.authRedirectPath = '/welcome'
          next()
        }
      )
      expect(res.headers.location).to.equal(
        `${getFrontendOrigin()}/welcome?access_code=ann-challenge&register=true`
      )
    })

    it('without a user', async () => {
      const { res, logged, events } = await finalize()
      expect(res.status).to.equal(401)
      expect(res.body.err).to.equal(
        'Cannot finalize auth - No user attached to session'
      )
      expect(logged).to.deep.equal(['debug'])
      expect(events).to.be.empty
    })

    it('with an error', async () => {
      const wrong = await finalize(signIn('wrong'))
      expect(wrong.res.body).to.deep.equal({ err: 'The input is wrong' })
      expect(wrong.logged).to.deep.equal(['info'])
      expect(endedSessions).to.equal(1)

      const broken = await finalize(signIn('broken'))
      expect(broken.res.status).to.equal(401)
      expect(broken.res.body.err).to.include('Unexpected issue arose')
      expect(broken.logged).to.deep.equal(['error'])
    })

    it('not twice', async () => {
      const { res, logged, events } = await finalize(
        signIn('ann'),
        (_req, res, next) => {
          res.status(403).send('Another step refused')
          next()
        }
      )
      expect(res.status).to.equal(403)
      expect(logged).to.deep.equal(['info'])
      expect(events).to.be.empty
    })
  })
})
