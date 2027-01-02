import type { UserEmail } from '@/modules/core/domain/userEmails/types'
import { verifyUserEmailFactory } from '@/modules/core/services/users/emailVerification'
import type { UserWithOptionalRole } from '@/modules/core/repositories/users'
import {
  EmailVerificationFinalizationError,
  EmailVerificationRequestError
} from '@/modules/emails/errors'
import {
  requestEmailVerificationFactory,
  requestNewEmailVerificationFactory
} from '@/modules/emails/services/verification/request'
import { expectToThrow } from '@/test/assertionHelper'
import bcrypt from 'bcrypt'
import { expect } from 'chai'

const never = async () => {
  throw new Error('This must not be used')
}

describe('Codes that verify an email address @emails', () => {
  const email = 'ada@example.org'

  const verify = async (code: string) => {
    const done: string[] = []
    const verification = {
      id: 'verification',
      email,
      code: await bcrypt.hash('123456', 4),
      createdAt: new Date()
    }
    const run = verifyUserEmailFactory({
      getPendingVerificationByEmail: async () => verification,
      markUserEmailAsVerified: async (params) => {
        done.push(`verified ${params.email}`)
        return undefined
      },
      deleteVerifications: async (address) => {
        done.push(`deleted ${address}`)
      }
    })
    return { done, run: () => run({ email, code }) }
  }

  it('verify the address once', async () => {
    const { done, run } = await verify('123456')
    await run()
    expect(done).to.deep.equal([`verified ${email}`, `deleted ${email}`])
  })

  it('change nothing if they are wrong', async () => {
    const { done, run } = await verify('123457')
    expect(await expectToThrow(run)).to.be.instanceOf(
      EmailVerificationFinalizationError
    )
    expect(done).to.deep.equal([])
  })

  describe('are not sent', () => {
    const found = { id: 'email', userId: 'user', email, verified: false } as UserEmail
    const deps = {
      getServerInfo: async () => ({} as never),
      deleteOldAndInsertNewVerification: never,
      renderEmail: never,
      sendEmail: never
    }
    const request = (user: UserWithOptionalRole | null, address?: UserEmail) =>
      requestEmailVerificationFactory({
        ...deps,
        getUser: async () => user,
        findPrimaryEmailForUser: async () => address
      })
    const user = { id: 'user', email } as UserWithOptionalRole

    const refusals: [string, () => Promise<unknown>, string][] = [
      ['without a user', () => request(user, found)(''), 'not specified'],
      ['to an unknown user', () => request(null, found)('user'), 'Unable to resolve'],
      [
        'to a user without an address',
        () => request(user, undefined)('user'),
        'Unable to resolve'
      ],
      [
        'to an address whose user is gone',
        () =>
          requestNewEmailVerificationFactory({
            ...deps,
            getUser: async () => null,
            findEmail: async () => found
          })('email'),
        'Unable to resolve'
      ]
    ]
    for (const [name, run, reason] of refusals) {
      it(name, async () => {
        const error = await expectToThrow(run)
        expect(error).to.be.instanceOf(EmailVerificationRequestError)
        expect(error.message).to.include(reason)
      })
    }
  })
})
