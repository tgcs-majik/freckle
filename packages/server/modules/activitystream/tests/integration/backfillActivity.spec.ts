import { db } from '@/db/knex'
import { buildTestProject } from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { getUntrackedProjectRolesFactory } from '@/modules/activitystream/services/backfillActivity'
import { expect } from 'chai'
import type { StreamAclRecord } from '@/modules/core/helpers/types'
import { StreamAcl } from '@/modules/core/dbSchema'
import { Roles } from '@speckle/shared'

describe('queries for activity backfill', () => {
  const LIMIT = 100
  const user = buildBasicTestUser()
  const secondUser = buildBasicTestUser()
  const project = buildTestProject({ workspaceId: null })

  const getUntrackedProjectRoles = getUntrackedProjectRolesFactory({ db })

  before(async () => {
    await createTestUser(user)
    await createTestUser(secondUser)

    await createTestStream(project, user)
  })

  it('retrieves no project acl if activity is present', async () => {
    // activity entry was made by create project function as owner

    const plans = await getUntrackedProjectRoles(LIMIT)

    expect(plans).to.be.an('array').that.has.lengthOf(0)
  })

  it('retrieves project acls if activity is missing the role update', async () => {
    await db<StreamAclRecord>(StreamAcl.name)
      .where({ resourceId: project.id, userId: user.id })
      .update({
        role: Roles.Stream.Contributor
      })

    const plans = await getUntrackedProjectRoles(LIMIT)

    expect(plans).to.be.an('array').that.has.lengthOf(1)
  })
})
