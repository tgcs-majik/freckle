import { beforeEachContext } from '@/test/hooks'
import { expect } from 'chai'
import {
  createRandomEmail,
  createRandomString
} from '@/modules/core/helpers/testHelpers'
import { db } from '@/db/knex'
import { GetProjectWithVersionsDocument } from '@/modules/core/graph/generated/graphql'
import { getFeatureFlags } from '@/modules/shared/helpers/envHelper'
import { createTestUser, login } from '@/test/authHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import { Commits, StreamCommits } from '@/modules/core/dbSchema'
import dayjs from 'dayjs'

const { FF_PERSONAL_PROJECTS_LIMITS_ENABLED } = getFeatureFlags()

describe('Versions graphql @core', () => {
  before(async () => {
    await beforeEachContext()
  })
  ;(FF_PERSONAL_PROJECTS_LIMITS_ENABLED ? describe : describe.skip)(
    'Version.referencedObject',
    () => {
      const tenDaysAgo = dayjs().subtract(10, 'day').toDate()
      it('should return version referencedObject if version is the last project version', async () => {
        const user = await createTestUser({
          name: createRandomString(),
          email: createRandomEmail()
        })

        const project1 = {
          id: '',
          name: createRandomString()
        }
        await createTestStream(project1, user)

        const version1 = {
          id: '',
          streamId: project1.id
        }
        await createTestCommit(version1 as BasicTestCommit, {
          owner: user
        })
        await db(Commits.name)
          .where({ id: version1.id })
          .update({ createdAt: tenDaysAgo })
        const version2 = {
          streamId: project1.id
        }
        await createTestCommit(version2 as BasicTestCommit, {
          owner: user
        })

        const version3 = {
          streamId: project1.id
        }
        await createTestCommit(version3 as BasicTestCommit, {
          owner: user
        })

        const session = await login(user)

        const res = await session.execute(GetProjectWithVersionsDocument, {
          id: project1.id
        })
        expect(res).to.not.haveGraphQLErrors()
        const versions = res.data?.project.versions.items
        const projectVersions = await db(Commits.name)
          .select([Commits.col.id, Commits.col.referencedObject])
          .join(StreamCommits.name, StreamCommits.col.commitId, Commits.col.id)
          .where({ streamId: project1.id })
          .orderBy(Commits.col.createdAt, 'desc')
        expect(versions).to.have.length(3)
        expect(versions?.[0]).to.deep.eq(projectVersions[0])
        expect(versions?.[1]).to.deep.eq(projectVersions[1])
        expect(versions?.[2]).to.deep.eq({
          ...projectVersions[2],
          referencedObject: null
        })
      })
    }
  )
})
