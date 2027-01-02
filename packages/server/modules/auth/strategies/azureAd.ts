import passport from 'passport'
import type { IProfile, VerifyCallback } from 'passport-azure-ad'
import { OIDCStrategy } from 'passport-azure-ad'
import type {
  AuthStrategyBuilder,
  AuthStrategyMetadata
} from '@/modules/auth/helpers/types'
import {
  getAzureAdClientId,
  getAzureAdClientSecret,
  getAzureAdIdentityMetadata,
  getAzureAdIssuer,
  getServerOrigin
} from '@/modules/shared/helpers/envHelper'
import type { Request } from 'express'
import type {
  PassportAuthenticateHandlerBuilder,
  SignInWithService
} from '@/modules/auth/domain/operations'

const azureAdStrategyBuilderFactory =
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
    const strategy: AuthStrategyMetadata & { callbackUrl: string } = {
      id: 'azuread',
      name: process.env.AZURE_AD_ORG_NAME || 'Microsoft',
      icon: 'mdi-microsoft',
      color: 'blue darken-3',
      url: '/auth/azure',
      callbackUrl: new URL('/auth/azure/callback', getServerOrigin()).toString()
    }

    const myStrategy = new OIDCStrategy(
      {
        identityMetadata: getAzureAdIdentityMetadata(),
        clientID: getAzureAdClientId(),
        responseType: 'code id_token',
        responseMode: 'form_post',
        issuer: getAzureAdIssuer(),
        redirectUrl: strategy.callbackUrl,
        allowHttpForRedirectUrl: true,
        clientSecret: getAzureAdClientSecret(),
        scope: ['profile', 'email', 'openid'],
        loggingLevel: process.env.NODE_ENV === 'development' ? 'info' : 'error',
        passReqToCallback: true
      },
      // Dunno why TS isn't picking up on the types automatically
      (
        req: Request,
        _iss: string,
        _sub: string,
        profile: IProfile,
        _accessToken: string,
        _refreshToken: string,
        done: VerifyCallback
      ) => {
        deps
          .signIn(req, strategy.name, {
            email: profile._json.email,
            name: profile._json.name || profile.displayName
          })
          .then((user) => done(null, user), done)
      }
    )

    passport.use(myStrategy)

    // 1. Auth init
    app.get(
      strategy.url,
      sessionMiddleware,
      moveAuthParamsToSessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('azuread-openidconnect')
    )

    // 2. Auth finish callback
    app.post(
      '/auth/azure/callback',
      sessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('azuread-openidconnect'),
      finalizeAuthMiddleware
    )

    return strategy
  }

export default azureAdStrategyBuilderFactory
