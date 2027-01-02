import { db } from '@/db/knex'
import type { LocalAuthRestApiHelpers } from '@/modules/auth/tests/helpers/registration'
import { localAuthRestApi } from '@/modules/auth/tests/helpers/registration'
import type { ProvidedUser } from '@/modules/auth/tests/helpers/signInProvider'
import { startSignInProvider } from '@/modules/auth/tests/helpers/signInProvider'
import { CreateServerInviteDocument } from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import { createRandomEmail } from '@/modules/core/helpers/testHelpers'
import { updateServerInfoFactory } from '@/modules/core/repositories/server'
import { createUserEmailFactory } from '@/modules/core/repositories/userEmails'
import { getFrontendOrigin } from '@/modules/shared/helpers/envHelper'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import { captureCreatedInvite } from '@/test/speckle-helpers/inviteHelper'
import { expect } from 'chai'
import type { Express as App, Request } from 'express'
import type { StrategyCreated } from 'passport'
import passport from 'passport'
import type { OIDCStrategy } from 'passport-azure-ad'
import request from 'supertest'

type MicrosoftInternals = {
  _options: { redirectUrl: string; scope: string }
  _verify: (
    req: Request,
    iss: string,
    sub: string,
    profile: object,
    accessToken: string,
    refreshToken: string,
    done: (err: Error | null, user?: Express.User) => void
  ) => void
}

const createUserEmail = createUserEmailFactory({ db })
const updateServerInfo = updateServerInfoFactory({ db })

describe('Sign in with another service @auth', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const challenge = 'the challenge'
  const env = { ...process.env }
  let provider: Awaited<ReturnType<typeof startSignInProvider>>
  let app: App
  let restApi: LocalAuthRestApiHelpers

  before(async () => {
    provider = await startSignInProvider()
    const { url, clientId, clientSecret } = provider
    Object.assign(process.env, {
      STRATEGY_OIDC: 'true',
      OIDC_NAME: 'Our provider',
      OIDC_DISCOVERY_URL: url,
      OIDC_CLIENT_ID: clientId,
      OIDC_CLIENT_SECRET: clientSecret,
      STRATEGY_GOOGLE: 'true',
      GOOGLE_CLIENT_ID: clientId,
      GOOGLE_CLIENT_SECRET: clientSecret,
      STRATEGY_GITHUB: 'true',
      GITHUB_CLIENT_ID: clientId,
      GITHUB_CLIENT_SECRET: clientSecret,
      STRATEGY_AZURE_AD: 'true',
      AZURE_AD_ORG_NAME: 'Our company',
      AZURE_AD_IDENTITY_METADATA: 'https://localhost/.well-known/openid-configuration',
      AZURE_AD_CLIENT_ID: clientId,
      AZURE_AD_CLIENT_SECRET: clientSecret
    })
    ;({ app } = await beforeEachContext())
    restApi = localAuthRestApi({ express: app })
    await createTestUser(admin)

    // These two know the addresses of their service by themselves
    const { _strategies: strategies } = passport as unknown as {
      _strategies: Record<string, { _oauth2: object }> & {
        'azuread-openidconnect': OIDCStrategy
      }
    }
    for (const [name, urls] of Object.entries({
      google: { _userProfileURL: `${url}/userinfo` },
      github: { _userProfileURL: `${url}/user`, _userEmailURL: `${url}/user/emails` }
    })) {
      Object.assign(strategies[name], urls)
      Object.assign(strategies[name]._oauth2, {
        _authorizeUrl: `${url}/authorize`,
        _accessTokenUrl: `${url}/token`
      })
    }

    // The library for Microsoft only speaks HTTPS, so only what follows it is tested
    const microsoft = strategies['azuread-openidconnect']
    microsoft.authenticate = function (
      this: StrategyCreated<OIDCStrategy> & MicrosoftInternals,
      req: Request
    ) {
      if (req.method === 'GET') {
        const query = new URLSearchParams({
          client_id: clientId, // eslint-disable-line camelcase
          redirect_uri: this._options.redirectUrl, // eslint-disable-line camelcase
          scope: this._options.scope
        })
        return this.redirect(`${url}/authorize?${query}`)
      }

      if (req.body.code !== provider.code) return this.fail('The reason')
      const profile = {
        oid: '1',
        displayName: provider.user.name,
        _json: provider.user
      }
      this._verify(req, 'iss', 'sub', profile, 'access', 'refresh', (err, user) =>
        err ? this.error(err) : this.success(user!)
      )
    }
  })

  after(async () => {
    provider.stop()
    process.env = env
    // The other tests need an app without these ways to sign in
    await beforeEachContext()
  })

  afterEach(async () => {
    await updateServerInfo({ inviteOnly: false })
  })

  const offered = async (): Promise<unknown> => {
    const res = await request(app)
      .post('/graphql')
      .send({ query: '{ serverInfo { authStrategies { id name url } } }' })
    return res.body.data.serverInfo.authStrategies
  }

  it('is offered by the server', async () => {
    expect(await offered()).to.have.deep.members([
      { id: 'google', name: 'Google', url: '/auth/goog' },
      { id: 'github', name: 'Github', url: '/auth/gh' },
      { id: 'azuread', name: 'Our company', url: '/auth/azure' },
      { id: 'oidc', name: 'Our provider', url: '/auth/oidc' },
      { id: 'local', name: 'Local', url: '/auth/local' }
    ])
  })

  const services = [
    { service: 'OpenID Connect', path: '/auth/oidc' },
    { service: 'Google', path: '/auth/goog' },
    { service: 'GitHub', path: '/auth/gh' },
    { service: 'Microsoft', path: '/auth/azure' }
  ]
  services.forEach(({ service, path }) =>
    describe(`(${service})`, () => {
      /** Goes to the service and comes back, as a browser does */
      const goAndComeBack = async (
        user: ProvidedUser,
        { token, ...answer }: { token?: string; code?: string; error?: string } = {}
      ) => {
        provider.user = user
        const browser = request.agent(app)
        const start = await browser
          .get(path)
          .query({ challenge, ...(token ? { token } : {}) })
        expect(start.status).to.equal(302)
        const target = new URL(start.headers.location)
        expect(target.origin + target.pathname).to.equal(`${provider.url}/authorize`)
        expect(target.searchParams.get('client_id')).to.equal(provider.clientId)
        expect(target.searchParams.get('scope')).to.include('email')

        const callback = new URL(target.searchParams.get('redirect_uri')!)
        const state = target.searchParams.get('state')
        const params = {
          ...(state ? { state } : {}),
          ...(answer.error ? answer : { code: provider.code, ...answer })
        }
        return service === 'Microsoft'
          ? await browser.post(callback.pathname).type('form').send(params)
          : await browser.get(callback.pathname).query(params)
      }

      const signIn = async (...args: Parameters<typeof goAndComeBack>) => {
        const res = await goAndComeBack(...args)
        expect(res.status, res.text).to.equal(302)
        const url = new URL(res.headers.location)
        const accessCode = url.searchParams.get('access_code')
        expect(accessCode, url.toString()).to.be.ok
        const accessToken = await restApi.getTokenFromAccessCode({
          accessCode: accessCode!,
          challenge
        })
        return {
          user: await restApi.authCheck({ token: accessToken }),
          isNew: url.searchParams.get('register') === 'true'
        }
      }

      /** The page of the web app that tells what is wrong */
      const refusal = async (...args: Parameters<typeof goAndComeBack>) => {
        const res = await goAndComeBack(...args)
        expect(res.status, res.text).to.equal(302)
        const url = new URL(res.headers.location)
        expect(url.origin).to.equal(new URL(getFrontendOrigin()).origin)
        return { page: url.pathname, ...Object.fromEntries(url.searchParams) } as {
          page: string
          message?: string
          email?: string
        }
      }

      it('makes a new user, and knows them the next time', async () => {
        const email = createRandomEmail()
        const first = await signIn({ email, name: 'Ada Lovelace' })
        expect(first.isNew).to.be.true
        expect(first.user).to.deep.include({
          email: email.toLowerCase(),
          name: 'Ada Lovelace',
          role: Roles.Server.User
        })
        expect(first.user.emails.map(({ verified }) => verified)).to.deep.equal([true])

        const second = await signIn({ email: email.toUpperCase(), name: 'Other Name' })
        expect(second.isNew).to.be.false
        expect(second.user).to.deep.equal(first.user)
      })

      it('needs an address', async () => {
        const res = await goAndComeBack({ name: 'Ada' })
        expect(res.status).to.be.greaterThan(499)
        expect(res.body.error.message).to.match(/^No email provided by/)
      })

      it('needs a code that the service knows', async () => {
        const user = { email: createRandomEmail(), name: 'Ada' }
        const res = await goAndComeBack(user, { code: 'another' })
        expect(res.headers.location ?? '').to.not.include('access_code')
      })

      it('needs a challenge', async () => {
        expect((await request(app).get(path)).status).to.equal(400)
      })

      it('needs the consent of the user', async () => {
        const { page } = await refusal({}, { error: 'access_denied' })
        expect(page).to.equal('/error')
      })

      it('refuses the address of a user who has not verified it', async () => {
        const email = `some+one.${createRandomEmail()}`.toLowerCase()
        await createTestUser(buildBasicTestUser({ email, verified: false }))
        expect(await refusal({ email, name: 'Ada' })).to.deep.equal({
          page: '/error-email-verify',
          email
        })
      })

      it('refuses an address that another user has added', async () => {
        const email = createRandomEmail().toLowerCase()
        const user = await createTestUser(buildBasicTestUser())
        await createUserEmail({ userEmail: { email, userId: user.id, verified: true } })
        expect((await refusal({ email, name: 'Ada' })).page).to.equal('/error')
      })

      it('needs an invitation if the server asks for one', async () => {
        const email = createRandomEmail().toLowerCase()
        const apollo = await testApolloServer({ authUserId: admin.id })
        const { token } = await captureCreatedInvite(async () => {
          await apollo.execute(
            CreateServerInviteDocument,
            { input: { email, serverRole: Roles.Server.Admin } },
            { assertNoErrors: true }
          )
        })
        await updateServerInfo({ inviteOnly: true })

        const uninvited = await refusal({ email, name: 'Ada' })
        expect(uninvited.page).to.equal('/error')
        expect(uninvited.message).to.include('This server is invite only')

        const someoneElse = { email: createRandomEmail(), name: 'Ada' }
        const other = await refusal(someoneElse, { token })
        expect(other.page).to.equal('/error')
        expect(other.message).to.include('Wrong e-mail address or invite token')

        const { user, isNew } = await signIn({ email, name: 'Ada' }, { token })
        expect(isNew).to.be.true
        expect(user).to.deep.include({ email, role: Roles.Server.Admin })

        // Those who are already in need none
        expect((await signIn({ email, name: 'Ada' })).user.id).to.equal(user.id)
      })

      if (service === 'GitHub') {
        it('takes the username of who has no name', async () => {
          const { user } = await signIn({ email: createRandomEmail() })
          expect(user.name).to.equal('username')
        })

        it('takes what the user tells about themselves', async () => {
          const bio = 'Writes programs'
          const { user } = await signIn({ email: createRandomEmail(), bio })
          expect(user.bio).to.equal(bio)
        })
      } else {
        it('needs a name', async () => {
          const { page, message } = await refusal({ email: createRandomEmail() })
          expect(page).to.equal('/error')
          expect(message).to.match(/name/i)
        })
      }

      if (service === 'OpenID Connect') {
        it('takes the name from its parts', async () => {
          /* eslint-disable camelcase */
          const names: [ProvidedUser, string][] = [
            [{ given_name: 'Ada', family_name: 'Lovelace' }, 'Ada Lovelace'],
            [{ given_name: 'Ada' }, 'Ada'],
            [{ family_name: 'Lovelace' }, 'Lovelace']
          ]
          /* eslint-enable camelcase */
          for (const [parts, name] of names) {
            const { user } = await signIn({ ...parts, email: createRandomEmail() })
            expect(user.name).to.equal(name)
          }
        })
      }
    })
  )

  // Makes the app again, so it has a place after the others
  describe('(without the name of an organisation)', () => {
    it('calls Microsoft by its own name', async () => {
      delete process.env.AZURE_AD_ORG_NAME
      ;({ app } = await beforeEachContext())
      expect(await offered()).to.deep.include({
        id: 'azuread',
        name: 'Microsoft',
        url: '/auth/azure'
      })
    })
  })
})
