import passport from 'passport'
import type { VerifyCallback } from 'passport-oauth2'
import { Strategy as GithubStrategy, type Profile } from 'passport-github2'
import type {
  AuthStrategyBuilder,
  AuthStrategyMetadata
} from '@/modules/auth/helpers/types'
import {
  getGithubClientId,
  getGithubClientSecret,
  getServerOrigin
} from '@/modules/shared/helpers/envHelper'
import type { Request } from 'express'
import { get } from 'lodash-es'
import type {
  PassportAuthenticateHandlerBuilder,
  SignInWithService
} from '@/modules/auth/domain/operations'

const githubStrategyBuilderFactory =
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
      id: 'github',
      name: 'Github',
      icon: 'mdi-github',
      color: 'grey darken-3',
      url: '/auth/gh',
      callbackUrl: '/auth/gh/callback'
    }

    const myStrategy = new GithubStrategy(
      {
        clientID: getGithubClientId(),
        clientSecret: getGithubClientSecret(),
        callbackURL: new URL(strategy.callbackUrl, getServerOrigin()).toString(),
        // WARNING, the 'user:email' scope belongs to the GITHUB scopes
        // DO NOT change it to our internal scope definitions !!!
        // You have been warned.
        scope: ['profile', 'user:email'],
        passReqToCallback: true
      },
      // I've no idea why, but TS refuses to type these params
      (
        req: Request,
        _accessToken: string,
        _refreshToken: string,
        profile: Profile,
        done: VerifyCallback
      ) => {
        deps
          .signIn(req, strategy.name, {
            email: profile.emails?.[0].value,
            // Every user of GitHub has a username
            name: profile.displayName || profile.username!,
            bio: get(profile, '_json.bio') || undefined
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
      deps.passportAuthenticateHandlerBuilder('github')
    )

    // 2. Auth finish
    app.get(
      strategy.callbackUrl,
      sessionMiddleware,
      deps.passportAuthenticateHandlerBuilder('github'),
      finalizeAuthMiddleware
    )

    return strategy
  }

export default githubStrategyBuilderFactory
