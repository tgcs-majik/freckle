import { db } from '@/db/knex'
import { getBatchedBranchCommitsFactory } from '@/modules/core/repositories/commits'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommits } from '@/test/speckle-helpers/commitHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { expect } from 'chai'
import { times } from 'lodash-es'

describe('The versions of models, read in batches', () => {
  it('are all there, each of them once', async () => {
    const owner = buildBasicTestUser()
    await createTestUser(owner)
    const project = await createTestStream(buildBasicTestProject(), owner)
    const models = await Promise.all(
      times(3, () =>
        createTestBranch({ branch: buildBasicTestModel(), stream: project, owner })
      )
    )
    const versions = times(
      150,
      (i): BasicTestCommit => ({
        id: '',
        objectId: '',
        streamId: project.id,
        authorId: owner.id,
        branchId: models[i % models.length].id
      })
    )
    await createTestCommits(versions, { owner, stream: project })

    const read: string[] = []
    const batches = getBatchedBranchCommitsFactory({ db })(
      models.map(({ id }) => id),
      { batchSize: 10 }
    )
    for await (const batch of batches) read.push(...batch.map((v) => v.commitId))
    expect(read.sort()).to.deep.equal(versions.map(({ id }) => id).sort())
  })
})
