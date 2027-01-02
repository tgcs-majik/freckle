import {
  GetNotificationPreferencesDocument,
  UpdateNotificationPreferencesDocument
} from '@/modules/core/graph/generated/graphql'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import { beforeEachContext } from '@/test/hooks'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

describe('Notification preferences in the API @notifications', () => {
  const admin = buildBasicTestUser({ role: Roles.Server.Admin })
  const user = buildBasicTestUser()
  const stranger = buildBasicTestUser()
  let apollo: TestApolloServer

  before(async () => {
    await beforeEachContext()
    await createTestUser(admin)
    await createTestUsers([user, stranger])
    apollo = await testApolloServer()
  })

  const read = (viewer: BasicTestUser) =>
    apollo.execute(
      GetNotificationPreferencesDocument,
      { userId: user.id },
      { authUserId: viewer.id }
    )
  const update = (preferences: Record<string, unknown>) =>
    apollo.execute(
      UpdateNotificationPreferencesDocument,
      { preferences },
      { authUserId: user.id }
    )

  const on = { email: true }
  const allOn = {
    activityDigest: on,
    mentionedInComment: on,
    newStreamAccessRequest: on,
    streamAccessRequestApproved: on
  }

  it('can be changed by the user, and stay on where nothing was said', async () => {
    const before = await read(user)
    expect(before).to.not.haveGraphQLErrors()
    expect(before.data!.user!.notificationPreferences).to.deep.equal(allOn)

    const res = await update({ activityDigest: { email: false } })
    expect(res).to.not.haveGraphQLErrors()
    expect(res.data!.userNotificationPreferencesUpdate).to.equal(true)

    const after = await read(user)
    expect(after.data!.user!.notificationPreferences).to.deep.equal({
      ...allOn,
      activityDigest: { email: false }
    })
  })

  it('must be known', async () => {
    const before = await read(user)
    expect(await update({ birthdays: on })).to.haveGraphQLErrors('unknown setting')
    expect((await read(user)).data).to.deep.equal(before.data)
  })

  it('can be read by administrators, but not by other users', async () => {
    expect(await read(admin)).to.not.haveGraphQLErrors()
    expect(await read(stranger)).to.haveGraphQLErrors(
      'You must be authenticated as the user'
    )
  })
})
