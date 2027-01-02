import { db } from '@/db/knex'
import {
  RequestVerificationByEmailDocument,
  RequestVerificationOfEmailDocument
} from '@/modules/core/graph/generated/graphql'
import { createRandomEmail } from '@/modules/core/helpers/testHelpers'
import { createUserEmailFactory } from '@/modules/core/repositories/userEmails'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import type { TestEmailListener } from '@/test/speckle-helpers/email'
import { createEmailListener } from '@/test/speckle-helpers/email'
import { expect } from 'chai'

describe('Requests to verify an email address @emails', () => {
  const user = buildBasicTestUser({ verified: false })
  const verified = buildBasicTestUser({ verified: true })
  const other = buildBasicTestUser()
  let apollo: TestApolloServer
  let emails: TestEmailListener

  before(async () => {
    await beforeEachContext()
    await createTestUsers([user, verified, other])
    apollo = await testApolloServer()
    emails = await createEmailListener()
  })

  after(async () => {
    await emails.destroy()
  })

  afterEach(() => {
    emails.reset()
  })

  const receivers = () => emails.getSends().map((e) => e.to)

  describe('of a second address', () => {
    const addEmail = (isVerified: boolean) =>
      createUserEmailFactory({ db })({
        userEmail: {
          userId: user.id,
          email: createRandomEmail().toLowerCase(),
          verified: isVerified,
          primary: false
        }
      })
    const ask = (id: string, { id: authUserId }: BasicTestUser = user) =>
      apollo.execute(RequestVerificationOfEmailDocument, { id }, { authUserId })

    it('send a code to it', async () => {
      const { id, email } = await addEmail(false)
      expect(await ask(id)).to.not.haveGraphQLErrors()
      expect(receivers()).to.deep.equal([email])
    })

    it('are refused if it is verified, unknown or of another user', async () => {
      const { id: verifiedId } = await addEmail(true)
      const { id } = await addEmail(false)
      expect(await ask(verifiedId)).to.haveGraphQLErrors('already verified')
      expect(await ask('unknown')).to.haveGraphQLErrors('Email not found')
      expect(await ask(id, other)).to.haveGraphQLErrors('Email not found')
      expect(receivers()).to.deep.equal([])
    })
  })

  it('without signing in send a code only to an address that needs it', async () => {
    const ask = async (email: string) => {
      const res = await apollo.execute(
        RequestVerificationByEmailDocument,
        { email },
        { assertNoErrors: true }
      )
      return res.data!.requestVerificationByEmail
    }
    expect(await ask(user.email)).to.equal(true)
    expect(await ask(verified.email)).to.equal(false)
    expect(await ask(createRandomEmail())).to.equal(false)
    expect(receivers()).to.deep.equal([user.email.toLowerCase()])
  })
})
