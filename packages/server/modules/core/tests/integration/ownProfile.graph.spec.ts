import {
  ActiveUserUpdateMutationDocument,
  GetActiveUserDocument,
  GetUserByIdDocument,
  GetUserFlagDocument,
  SetUserFlagDocument
} from '@/modules/core/graph/generated/graphql'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { expect } from 'chai'

describe('The profile of the user @core-users', () => {
  const user = buildBasicTestUser()
  let apollo: TestApolloServer

  before(async () => {
    await createTestUser(user)
    apollo = await testApolloServer({ authUserId: user.id })
  })

  it('can be changed in parts', async () => {
    const update = async (change: Record<string, string>) => {
      const res = await apollo.execute(ActiveUserUpdateMutationDocument, {
        user: change
      })
      expect(res).to.not.haveGraphQLErrors()
      return res.data!.activeUserMutations.update
    }
    const profile = { name: 'New Name', bio: 'About me', company: 'Company' }
    expect(await update(profile)).to.deep.equal({ ...profile, avatar: null })
    expect(await update({ bio: 'Other' })).to.deep.equal({
      ...profile,
      bio: 'Other',
      avatar: null
    })

    const { data } = await apollo.execute(GetActiveUserDocument, {})
    expect(data!.activeUser!.name).to.equal('New Name')
  })

  it('is empty without signing in', async () => {
    const res = await (await testApolloServer()).execute(GetUserByIdDocument, {})
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.user).to.equal(null)
  })

  it('remembers known flags', async () => {
    const key = 'presentationsFeatureNudgeDismissed'
    const get = async () => {
      const { data } = await apollo.execute(
        GetUserFlagDocument,
        { key },
        { assertNoErrors: true }
      )
      return data!.activeUser!.meta.flag
    }
    const set = (key: string, value: boolean) =>
      apollo.execute(SetUserFlagDocument, { key, value })

    expect(await get()).to.equal(false)
    for (const value of [true, false]) {
      const res = await set(key, value)
      expect(res).to.not.haveGraphQLErrors()
      expect(res.data!.activeUserMutations.meta.setFlag).to.equal(value)
      expect(await get()).to.equal(value)
    }
    expect(await set('other', true)).to.haveGraphQLErrors('is not known')
    expect(
      await apollo.execute(GetUserFlagDocument, { key: 'other' })
    ).to.haveGraphQLErrors('is not known')
  })
})
