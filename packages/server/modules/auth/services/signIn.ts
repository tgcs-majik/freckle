import type { SignInWithService } from '@/modules/auth/domain/operations'
import type { GetServerInfo } from '@/modules/core/domain/server/operations'
import type {
  FindOrCreateValidatedUser,
  LegacyGetUserByEmail
} from '@/modules/core/domain/users/operations'
import {
  UnverifiedEmailSSOLoginError,
  UserInputError
} from '@/modules/core/errors/userinput'
import { ServerInviteResourceType } from '@/modules/serverinvites/domain/constants'
import { getResourceTypeRole } from '@/modules/serverinvites/helpers/core'
import type {
  FinalizeInvitedServerRegistration,
  ResolveAuthRedirectPath,
  ValidateServerInvite
} from '@/modules/serverinvites/services/operations'
import { EnvironmentResourceError } from '@/modules/shared/errors'

/**
 * Finds the user that another service has identified, or makes a new one
 */
export const signInWithServiceFactory =
  (deps: {
    getServerInfo: GetServerInfo
    getUserByEmail: LegacyGetUserByEmail
    findOrCreateUser: FindOrCreateValidatedUser
    validateServerInvite: ValidateServerInvite
    finalizeInvitedServerRegistration: FinalizeInvitedServerRegistration
    resolveAuthRedirectPath: ResolveAuthRedirectPath
  }): SignInWithService =>
  async (req, service, { email, ...profile }) => {
    if (!email) {
      throw new EnvironmentResourceError(`No email provided by ${service}`)
    }

    // Who is already in can sign in, also if the server is by invitation only
    const existingUser = await deps.getUserByEmail({ email })
    if (existingUser) {
      if (!existingUser.verified) {
        throw new UnverifiedEmailSSOLoginError(undefined, { info: { email } })
      }
      return { id: existingUser.id, email: existingUser.email }
    }

    const { token, newsletterConsent } = req.session
    const { inviteOnly } = await deps.getServerInfo()
    if (inviteOnly && !token) {
      throw new UserInputError(
        'This server is invite only. The invite link may have expired or the invite may have been revoked. Please authenticate yourself through a valid invite link.'
      )
    }

    // An invitation must be valid, also if the server does not ask for one
    const invite = token ? await deps.validateServerInvite(email, token) : undefined

    const newUser = await deps.findOrCreateUser({
      user: {
        ...profile,
        email,
        role: invite
          ? getResourceTypeRole(invite.resource, ServerInviteResourceType)
          : undefined,
        signUpContext: {
          req,
          isInvite: !!invite,
          newsletterConsent: !!newsletterConsent
        }
      }
    })
    await deps.finalizeInvitedServerRegistration(email, newUser.id)
    req.authRedirectPath = deps.resolveAuthRedirectPath(invite)

    return { ...newUser, isInvite: !!invite }
  }
