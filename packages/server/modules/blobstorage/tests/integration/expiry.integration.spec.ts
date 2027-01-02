import { db } from '@/db/knex'
import { BlobStorage, getBlobsFactory } from '@/modules/blobstorage/repositories'
import { scheduleBlobPendingUploadExpiry } from '@/modules/blobstorage/tasks'
import { createBlobs } from '@/modules/blobstorage/tests/helpers'
import type { ScheduleExecution } from '@/modules/core/domain/scheduledTasks/operations'
import { getFileUploadUrlExpiryMinutes } from '@/modules/shared/helpers/envHelper'
import { testLogger as logger } from '@/observability/logging'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import { beforeEachContext } from '@/test/hooks'
import { buildBasicTestProject } from '@/modules/core/tests/helpers/creation'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { TIME_MS } from '@speckle/shared'
import { BlobUploadStatus } from '@speckle/shared/blobs'
import { expect } from 'chai'
import { keyBy } from 'lodash-es'

describe('Uploads that never end @blobstorage', () => {
  it('are marked as failed when their address is no longer valid', async () => {
    await beforeEachContext()
    const project = await createTestStream(
      buildBasicTestProject(),
      await createTestUser(buildBasicTestUser())
    )
    const blobs = await createBlobs({ streamId: project.id, number: 3 })
    const [late, waiting, complete] = blobs.map((b) => b.id)
    const minutesAgo = (minutes: number) =>
      new Date(Date.now() - minutes * TIME_MS.minute)
    const update = (id: string, uploadStatus: BlobUploadStatus, createdAt: Date) =>
      db(BlobStorage.name).where({ id }).update({ uploadStatus, createdAt })
    const limit = getFileUploadUrlExpiryMinutes()
    await update(late, BlobUploadStatus.Pending, minutesAgo(limit + 2))
    await update(waiting, BlobUploadStatus.Pending, minutesAgo(limit))
    await update(complete, BlobUploadStatus.Completed, minutesAgo(limit + 2))

    const tasks: Parameters<ScheduleExecution>[2][] = []
    await scheduleBlobPendingUploadExpiry({
      scheduleExecution: (_cron, _name, run) => {
        tasks.push(run)
        return {} as ReturnType<ScheduleExecution>
      }
    })
    expect(tasks).to.have.length(1)
    await tasks[0](new Date(), { logger })

    const after = keyBy(
      await getBlobsFactory({ db })({ blobIds: [late, waiting, complete] }),
      (b) => b.id
    )
    expect(after[late].uploadStatus).to.equal(BlobUploadStatus.Error)
    expect(after[late].uploadError).to.include('EXPIRED_PENDING_UPLOAD')
    expect(after[waiting].uploadStatus).to.equal(BlobUploadStatus.Pending)
    expect(after[complete].uploadStatus).to.equal(BlobUploadStatus.Completed)
    expect(after[complete].uploadError).to.equal(null)
  })
})
