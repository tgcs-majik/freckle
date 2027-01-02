import type { Strategy, AuthenticateOptions } from 'passport'
import passport from 'passport'
import type { Request, Response, NextFunction, RequestHandler } from 'express'
import { ensureError, type Optional } from '@speckle/shared'
import { get, isArray, isObjectLike, isString } from 'lodash-es'
import type { PassportAuthenticateHandlerBuilder } from '@/modules/auth/domain/operations'
import { ExpectedAuthFailure } from '@/modules/auth/domain/const'
import type { ResolveAuthRedirectPath } from '@/modules/serverinvites/services/operations'
import { BaseError } from '@/modules/shared/errors'

const resolveInfoMessage = (
  info?: Optional<string | Record<string, unknown> | Array<string | undefined>>
) => {
  if (!info) return null
  if (isString(info)) return info
  if (isArray(info)) {
    const arrayStrings = info.filter(isString)
    if (arrayStrings.length) return arrayStrings.join(', ')
  }
  if (isObjectLike(info)) {
    const message = get(info, 'message')
    if (isString(message)) return message
  }

  return null
}

const defaultErrorPath = (message: string) =>
  `/error?message=${encodeURIComponent(message)}`
const unverifiedEmailPath = (email: string) =>
  `/error-email-verify?email=${encodeURIComponent(email)}`

export const passportAuthenticationCallbackFactory =
  (context: {
    strategy: Strategy | string
    req: Request
    res: Response
    next: NextFunction
    resolveAuthRedirectPath: ResolveAuthRedirectPath
  }) =>
  (
    callbackError: unknown,
    user: Optional<Express.User>,
    info: Optional<string | Record<string, unknown> | Array<string | undefined>>
  ) => {
    const { strategy, req, res, next, resolveAuthRedirectPath } = context
    const redirect = (path: string) =>
      res.redirect(new URL(path, resolveAuthRedirectPath()).toString())

    // Errors that the user can do something about lead to a page that tells what is wrong
    if (
      callbackError instanceof BaseError &&
      callbackError.name in ExpectedAuthFailure
    ) {
      req.log.info(
        { err: callbackError, strategy },
        'Authentication refused for strategy "{strategy}"'
      )
      const { email } = callbackError.info()
      return redirect(
        callbackError.name === ExpectedAuthFailure.UnverifiedEmailSSOLoginError
          ? unverifiedEmailPath(`${email}`)
          : defaultErrorPath(callbackError.message)
      )
    }

    // invalid_grant is a common error from strategies such as Google and a number of reasons
    // can cause it. Many user-related issues, so we will treat it as user-related.
    // https://blog.timekit.io/google-oauth-invalid-grant-nightmare-and-how-to-fix-it-9f4efaf1da35
    if (
      get(callbackError, 'name') === 'TokenError' &&
      get(callbackError, 'code') === 'invalid_grant'
    ) {
      req.log.warn(
        { err: callbackError, strategy },
        'Authentication error for strategy "{strategy}" encountered an Invalid Grant error'
      )
      return redirect(
        defaultErrorPath('Failed to authenticate, please refer to your SSO provider.')
      )
    }

    if (callbackError) {
      const err = ensureError(
        callbackError,
        'Unknown authentication error. Please contact server admins'
      )
      req.log.error({ err, strategy }, 'Authentication error for strategy "{strategy}"')
      return next(err)
    }

    if (user) {
      req.user = user
      return next()
    }

    // The service refused, or its answer was not valid
    req.log.error(
      { info, strategy },
      'Authentication failed without an error for strategy "{strategy}"'
    )
    return redirect(
      defaultErrorPath(
        resolveInfoMessage(info) || 'Failed to authenticate, contact server admins'
      )
    )
  }

/**
 * Wrapper for passport.authenticate that handles success & failure scenarios correctly
 * (passport.authenticate() by default doesn't, so don't use it)
 */
export const passportAuthenticateHandlerBuilderFactory =
  (deps: {
    resolveAuthRedirectPath: ResolveAuthRedirectPath
  }): PassportAuthenticateHandlerBuilder =>
  (
    strategy: Strategy | string,
    options: Optional<AuthenticateOptions> = undefined
  ): RequestHandler => {
    return (req, res, next) => {
      passport.authenticate(
        strategy,
        options || {},
        passportAuthenticationCallbackFactory({ ...deps, strategy, req, res, next })
      )(req, res, next)
    }
  }
