import passport from 'passport'
import { Strategy as GoogleStrategy } from 'passport-google-oauth20'
import type {
  AuthStrategyMetadata,
  AuthStrategyBuilder
} from '@/modules/auth/helpers/types'
import {
  getGoogleClientId,
  getGoogleClientSecret
} from '@/modules/shared/helpers/envHelper'
import type {
  PassportAuthenticateHandlerBuilder,
  SignInWithService
} from '@/modules/auth/domain/operations'

const googleStrategyBuilderFactory =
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
      id: 'google',
      name: 'Google',
      icon: 'mdi-google',
      color: 'red darken-3',
      url: '/auth/goog',
      callbackUrl: '/auth/goog/callback'
    }

    const myStrategy = new GoogleStrategy(
      {
        clientID: getGoogleClientId(),
        clientSecret: getGoogleClientSecret(),
        callbackURL: strategy.callbackUrl,
        scope: ['profile', 'email'],
        passReqToCallback: true
      },
      (req, _accessToken, _refreshToken, profile, done) => {
        deps
          .signIn(req, strategy.name, {
            email: profile.emails?.[0].value,
            name: profile.displayName,
            avatar: profile._json.picture
          })
          .then((user) => done(null, user), done)
      }
    )

    passport.use(myStrategy)

    // 1. Init Auth
    app.get(
      strategy.url,
      sessionMiddleware,
      moveAuthParamsToSessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('google')
    )

    // 2. Auth callback
    app.get(
      strategy.callbackUrl,
      sessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('google'),
      finalizeAuthMiddleware
    )

    return strategy
  }

export default googleStrategyBuilderFactory
