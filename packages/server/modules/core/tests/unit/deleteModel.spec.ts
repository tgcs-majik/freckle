import type { Branch } from '@/modules/core/domain/branches/types'
import { BranchDeleteError, BranchUpdateError } from '@/modules/core/errors/branch'
import type { StreamWithOptionalRole } from '@/modules/core/repositories/streams'
import { deleteBranchAndNotifyFactory } from '@/modules/core/services/branch/management'
import { expectToThrow } from '@/test/assertionHelper'
import type { StreamRoles } from '@speckle/shared'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

describe('Deleting a model @core', () => {
  const model = { id: 'model', name: 'walls', streamId: 'project', authorId: 'author' }

  const remove = async (
    found: Partial<Branch> | undefined,
    options: { userId?: string; role?: StreamRoles; isThere?: boolean } = {}
  ) => {
    const { userId = 'author', role, isThere = true } = options
    const news: string[] = []
    const isDeleted = await deleteBranchAndNotifyFactory({
      getStream: async () => ({ id: 'project', role } as StreamWithOptionalRole),
      getBranchById: async () => found as Branch | undefined,
      deleteBranchById: async () => (isThere ? 1 : 0),
      emitEvent: async ({ eventName }) => {
        news.push(eventName)
      }
    })({ id: 'model', projectId: 'project' }, userId)
    return { isDeleted, news }
  }

  it('is for who made it, and for an owner of the project', async () => {
    const done = { isDeleted: true, news: ['models.deleted'] }
    expect(await remove(model)).to.deep.equal(done)
    expect(
      await remove(model, { userId: 'owner', role: Roles.Stream.Owner })
    ).to.deep.equal(done)

    const error = await expectToThrow(() =>
      remove(model, { userId: 'another', role: Roles.Stream.Contributor })
    )
    expect(error).to.be.instanceOf(BranchUpdateError)
    expect(error.message).to.include('Only the branch creator or stream owners')
  })

  it('needs a model of the project that is not the main one', async () => {
    const refusals = [
      { found: undefined, type: BranchUpdateError, reason: 'Branch not found' },
      {
        found: { ...model, streamId: 'another' },
        type: BranchUpdateError,
        reason: 'do not match'
      },
      {
        found: { ...model, name: 'main' },
        type: BranchDeleteError,
        reason: 'Cannot delete the main branch'
      }
    ]
    for (const { found, type, reason } of refusals) {
      const error = await expectToThrow(() => remove(found))
      expect(error).to.be.instanceOf(type)
      expect(error.message).to.include(reason)
    }
  })

  it('sends no news if somebody else was faster', async () => {
    expect(await remove(model, { isThere: false })).to.deep.equal({
      isDeleted: false,
      news: []
    })
  })
})
