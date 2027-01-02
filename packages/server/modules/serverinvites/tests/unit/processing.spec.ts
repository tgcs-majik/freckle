import type { User } from '@/modules/core/domain/users/types'
import type { UserEmail } from '@/modules/core/domain/userEmails/types'
import type { ServerInfo } from '@/modules/core/helpers/types'
import type { ServerInviteRecord } from '@/modules/serverinvites/domain/types'
import {
  InviteCreateValidationError,
  InviteFinalizingError,
  InviteNotFoundError
} from '@/modules/serverinvites/errors'
import { buildUserTarget } from '@/modules/serverinvites/helpers/core'
import {
  finalizeResourceInviteFactory,
  validateServerInviteFactory
} from '@/modules/serverinvites/services/processing'
import { expectToThrow } from '@/test/assertionHelper'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

describe('Using an invitation @serverinvites', () => {
  const email = 'invited@example.org'
  const invite = (target: string) =>
    ({
      id: 'invite',
      target,
      inviterId: 'inviter',
      token: 'token',
      resource: {
        resourceType: 'project',
        resourceId: 'project',
        role: Roles.Stream.Reviewer,
        primary: true
      }
    } as unknown as ServerInviteRecord)

  /** Uses the invitation, and keeps in `log` what was done */
  const use = (
    params: {
      target?: string
      missing?: string
      existingEmail?: boolean
      accept?: boolean
      invalid?: Error
      broken?: boolean
      restoreFails?: boolean
    } = {}
  ) => {
    const { target = buildUserTarget('user')!, accept = true } = params
    const log: string[] = []

    const run = () =>
      finalizeResourceInviteFactory({
        findInvite: (async () => invite(target)) as unknown as Parameters<
          typeof finalizeResourceInviteFactory
        >[0]['findInvite'],
        validateInvite: async () => {},
        processInvite: async () => {
          if (params.broken) throw new Error('The database is gone')
          log.push('processed')
        },
        deleteInvitesByTarget: async () => {
          log.push('deleted')
          return true
        },
        insertInviteAndDeleteOld: async () => {
          if (params.restoreFails) throw new Error('This is gone as well')
          log.push('restored')
          return { deleted: 0, invite: invite(target) }
        },
        emitEvent: async () => {
          log.push('told')
        },
        findEmail: async () => (params.existingEmail ? ({} as UserEmail) : undefined),
        validateAndCreateUserEmail: async ({ userEmail }) => {
          log.push(`${userEmail.email} of ${userEmail.userId}`)
          return {} as UserEmail
        },
        collectAndValidateResourceTargets: async () => {
          if (params.invalid) throw params.invalid
          return []
        },
        getServerInfo: async () => ({} as ServerInfo),
        getUser: async (id) => (id === params.missing ? null : ({ id } as User))
      })({
        finalizerUserId: 'user',
        accept,
        token: 'token',
        finalizerResourceAccessLimits: null,
        allowAttachingNewEmail: true
      })
    return { run, log }
  }

  const expectError = async (
    { run }: ReturnType<typeof use>,
    type: new () => Error,
    message: string
  ) => {
    const error = await expectToThrow(run)
    expect(error).to.be.instanceOf(type)
    expect(error.message).to.include(message)
  }

  it('adds the invited address to the account of who accepts', async () => {
    const accepted = use({ target: email })
    await accepted.run()
    expect(accepted.log).to.deep.equal([
      'deleted',
      `${email} of user`,
      'processed',
      'told'
    ])

    const declined = use({ target: email, accept: false })
    await declined.run()
    expect(declined.log).to.deep.equal(['deleted', 'processed', 'told'])
  })

  it('is refused if the address is already of an account', async () => {
    const used = use({ target: email, existingEmail: true })
    await expectError(used, InviteFinalizingError, 'mismatched invite')
    expect(used.log).to.be.empty
  })

  it('needs who invited and who is invited', async () => {
    for (const [missing, message] of [
      ['inviter', 'Inviter not found'],
      ['user', 'Finalizer not found']
    ]) {
      const used = use({ missing })
      await expectError(used, InviteFinalizingError, message)
      expect(used.log).to.be.empty

      // Declining is always possible
      await use({ missing, accept: false }).run()
    }
  })

  it('is refused if it could not be made today', async () => {
    const refused = use({ invalid: new InviteCreateValidationError('Not any more') })
    await expectError(refused, InviteFinalizingError, 'Not any more')

    const broken = new Error('The database is gone')
    expect(await expectToThrow(use({ invalid: broken }).run)).to.equal(broken)
  })

  it('can be used again if something broke', async () => {
    const used = use({ broken: true })
    await expectError(used, InviteFinalizingError, 'Failed to process invite')
    expect(used.log).to.deep.equal(['deleted', 'restored'])

    await expectError(
      use({ broken: true, restoreFails: true }),
      InviteFinalizingError,
      'The database is gone'
    )
  })

  it('to the server tells what may be wrong', async () => {
    const validate = validateServerInviteFactory({ findServerInvite: async () => null })

    for (const [token, message] of [
      ['token', 'Wrong e-mail address or invite token.'],
      [undefined, 'Wrong e-mail address. ']
    ]) {
      const error = await expectToThrow(() => validate(email, token))
      expect(error).to.be.instanceOf(InviteNotFoundError)
      expect(error.message).to.include(message)
    }
  })
})
