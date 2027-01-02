import passport from 'passport'
import { Issuer, Strategy } from 'openid-client'
import {
  getOidcDiscoveryUrl,
  getOidcClientId,
  getOidcClientSecret,
  getOidcName,
  getServerOrigin
} from '@/modules/shared/helpers/envHelper'
import { getNameFromUserInfo } from '@/modules/auth/helpers/oidc'
import type {
  AuthStrategyBuilder,
  AuthStrategyMetadata
} from '@/modules/auth/helpers/types'
import type {
  PassportAuthenticateHandlerBuilder,
  SignInWithService
} from '@/modules/auth/domain/operations'

const oidcStrategyBuilderFactory =
  (deps: {
    signIn: SignInWithService
    passportAuthenticateHandlerBuilder: PassportAuthenticateHandlerBuilder
  }): AuthStrategyBuilder =>
  async (
    app,
    sessionMiddleware,
    moveAuthParamsToSessionMiddleware,
    finalizeAuthMiddleware
  ) => {
    const oidcIssuer = await Issuer.discover(getOidcDiscoveryUrl())
    const strategy: AuthStrategyMetadata & { callbackUrl: string } = {
      id: 'oidc',
      name: getOidcName(),
      icon: 'mdi-badge-account-horizontal-outline',
      color: 'blue darken-3',
      url: '/auth/oidc',
      callbackUrl: new URL('/auth/oidc/callback', getServerOrigin()).toString()
    }

    const client = new oidcIssuer.Client({
      // eslint-disable-next-line camelcase
      client_id: getOidcClientId(),
      // eslint-disable-next-line camelcase
      client_secret: getOidcClientSecret(),
      // eslint-disable-next-line camelcase
      redirect_uris: [strategy.callbackUrl],
      // eslint-disable-next-line camelcase
      response_types: ['code']
    })

    passport.use(
      'oidc',
      new Strategy<Express.User>(
        { client, passReqToCallback: true },
        (req, _tokenSet, userinfo, done) => {
          deps
            .signIn(req, strategy.name, {
              email: userinfo.email,
              name: getNameFromUserInfo(userinfo)
            })
            .then((user) => done(null, user), done)
        }
      )
    )

    // 1. Auth init
    app.get(
      strategy.url,
      sessionMiddleware,
      moveAuthParamsToSessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('oidc', { scope: 'openid profile email' })
    )

    // 2. Auth finalize
    app.get(
      '/auth/oidc/callback',
      sessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('oidc', {
        failureRedirect: '/error?message=Failed to authenticate.'
      }),
      finalizeAuthMiddleware
    )

    return strategy
  }

export default oidcStrategyBuilderFactory
