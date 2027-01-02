import { db } from '@/db/knex'
import {
  createAppFactory,
  createAuthorizationCodeFactory
} from '@/modules/auth/repositories/apps'
import {
  buildBasicTestUser,
  createAuthTokenForUser,
  createTestUser
} from '@/test/authHelper'
import { beforeEachContext } from '@/test/hooks'
import { Scopes, TIME_MS } from '@speckle/shared'
import { expect } from 'chai'
import type { Express } from 'express'
import request from 'supertest'

describe('Access codes for apps @auth', () => {
  const user = buildBasicTestUser()
  const challenge = 'the challenge'
  let app: Express
  let token: string

  before(async () => {
    ;({ app } = await beforeEachContext())
    await createTestUser(user)
    token = await createAuthTokenForUser(user.id)
  })

  const createApp = async (redirectUrl: string) =>
    await createAppFactory({ db })({
      name: 'an app',
      public: true,
      scopes: [Scopes.Streams.Read],
      redirectUrl,
      authorId: user.id
    })

  const ask = async (query: Record<string, string>) =>
    await request(app).get('/auth/accesscode').query(query)
  const exchange = async (body: object) =>
    await request(app).post('/auth/token').send(body)

  for (const redirectUrl of [
    'https://example.org/callback',
    'https://example.org/callback?from=speckle',
    'myapp://callback'
  ]) {
    it(`are given to ${redirectUrl}`, async () => {
      const { id: appId, secret: appSecret } = await createApp(redirectUrl)
      const res = await ask({ appId, challenge, token, preventRedirect: 'true' })
      expect(res.status).to.equal(200)

      const url = new URL(res.body.redirectUrl)
      const accessCode = url.searchParams.get('access_code')
      expect(accessCode).to.be.ok
      url.searchParams.delete('access_code')
      expect(url.toString()).to.equal(redirectUrl)

      const tokens = await exchange({ appId, appSecret, accessCode, challenge })
      expect(tokens.status).to.equal(200)
      expect(tokens.body).to.have.all.keys('token', 'refreshToken')

      const fresh = await exchange({
        appId,
        appSecret,
        refreshToken: tokens.body.refreshToken
      })
      expect(fresh.status).to.equal(200)
      expect(fresh.headers['cache-control']).to.equal('no-cache, no-store')
      expect(fresh.body).to.have.all.keys('token', 'refreshToken')
    })
  }

  it('need an app, a challenge, and a token that may make tokens', async () => {
    const { id: appId } = await createApp('https://example.org')
    const weakToken = await createAuthTokenForUser(user.id, [Scopes.Streams.Read])
    const good = { appId, challenge, token }
    for (const [query, message] of [
      [{ challenge, token }, 'appId missing'],
      [{ ...good, appId: 'nothing' }, 'App does not exist'],
      [{ appId, token }, 'Missing challenge'],
      [{ appId, challenge }, 'Missing token'],
      [{ ...good, token: 'nothing' }, 'Invalid token'],
      [{ ...good, token: weakToken }, 'scope']
    ] as [Record<string, string>, string][]) {
      const res = await ask(query)
      expect(res.status, message).to.equal(400)
      expect(res.text).to.include(message)
    }
  })

  it('are only exchanged for a complete request', async () => {
    const good = { appId: 'a', appSecret: 'a', accessCode: 'a', challenge }
    for (const [change, message] of [
      [{ appId: undefined }, 'App Id is required'],
      [{ appSecret: undefined }, 'App Secret is required'],
      [{ accessCode: undefined }, 'Access Code is required'],
      [{ challenge: undefined }, 'Challenge is required'],
      [{ refreshToken: '' }, 'refresh token is required']
    ] as [object, string][]) {
      const res = await exchange({ ...good, ...change })
      expect(res.status, message).to.equal(401)
      expect(res.body.err).to.include(message)
    }
  })

  describe('are refused', () => {
    /** An app, and a code for it that is this old */
    const createCode = async (age = 0) => {
      const { id: appId, secret: appSecret } = await createApp('https://example.org')
      const accessCode = await createAuthorizationCodeFactory({ db })({
        appId,
        userId: user.id,
        challenge
      })
      await db('authorization_codes')
        .where({ id: accessCode })
        .update({ createdAt: new Date(Date.now() - age) })
      return { appId, appSecret, accessCode, challenge }
    }
    const refuse = async (body: object, message: string) => {
      const res = await exchange(body)
      expect(res.status, message).to.equal(401)
      expect(res.body).to.deep.equal({ err: message })
    }

    it('after ten minutes, with another challenge or without the secret', async () => {
      await refuse(await createCode(11 * TIME_MS.minute), 'Access code expired')
      await refuse(
        { ...(await createCode()), challenge: 'another' },
        'Code challenge mismatch. Ensure the same challenge is used for authentication and token exchange.'
      )
      await refuse(
        { ...(await createCode()), appSecret: 'another' },
        'Invalid app secret. Ensure the app secret is correct.'
      )
      expect((await exchange(await createCode(9 * TIME_MS.minute))).status).to.equal(
        200
      )
    })

    it('the second time', async () => {
      const code = await createCode()
      expect((await exchange(code)).status).to.equal(200)
      await refuse(code, 'Access code not found.')
    })

    it('when a token is renewed with something wrong', async () => {
      const { appId, appSecret, ...code } = await createCode()
      const { refreshToken } = (await exchange({ appId, appSecret, ...code })).body
      const good = { appId, appSecret, refreshToken }
      const id = refreshToken.slice(0, 10)

      await refuse({ ...good, refreshToken: 'another' }, 'Invalid request')
      await refuse({ ...good, refreshToken: `${id}another` }, 'Invalid token')
      await refuse({ ...good, appSecret: 'another' }, 'Invalid request')
      expect((await exchange(good)).status).to.equal(200)

      // six months are over
      await db('refresh_tokens')
        .where({ id })
        .update({ createdAt: new Date(0) })
      await refuse(good, 'Refresh token expired')
      await refuse(good, 'Invalid request')
    })
  })
})
