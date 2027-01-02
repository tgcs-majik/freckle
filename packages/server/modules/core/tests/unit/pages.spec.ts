import { BranchNotFoundError } from '@/modules/core/errors/branch'
import { getPaginatedStreamBranchesFactory } from '@/modules/core/services/branch/retrieval'
import {
  getBranchCommitsTotalCountByNameFactory,
  getPaginatedBranchCommitsFactory,
  getPaginatedBranchCommitsItemsByNameFactory,
  legacyGetPaginatedStreamCommitsFactory
} from '@/modules/core/services/commit/retrieval'
import { BadRequestError } from '@/modules/shared/errors'
import { getMaximumProjectModelsPerPage } from '@/modules/shared/helpers/envHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

describe('Pages of models and versions @core', () => {
  const never = async () => {
    throw new Error('Nothing may be asked')
  }

  it('have a highest length', async () => {
    const deps = {
      getPaginatedStreamBranchesPage: never,
      getStreamBranchCount: never,
      getSpecificBranchCommits: never,
      getPaginatedBranchCommitsItems: never,
      getBranchCommitsTotalCount: never,
      legacyGetPaginatedStreamCommitsPage: never,
      getStreamCommitCount: never
    }
    for (const ask of [
      () =>
        getPaginatedStreamBranchesFactory(deps)('project', {
          limit: getMaximumProjectModelsPerPage() + 1
        }),
      () => getPaginatedBranchCommitsFactory(deps)({ branchId: 'model', limit: 101 }),
      () => legacyGetPaginatedStreamCommitsFactory(deps)('project', { limit: 101 })
    ]) {
      const error = await expectToThrow(ask)
      expect(error).to.be.instanceOf(BadRequestError)
      expect(error.message).to.match(/^Cannot return more than \d+ items/)
    }
  })

  it('need the name of a model that exists', async () => {
    const names: string[] = []
    const deps = {
      getStreamBranchByName: async (_projectId: string, name: string) => {
        names.push(name)
        return null
      },
      getBranchCommitsTotalCount: never,
      getPaginatedBranchCommitsItems: never
    }
    const model = { streamId: 'project', branchName: 'Bridge' }
    for (const ask of [
      () => getBranchCommitsTotalCountByNameFactory(deps)(model),
      () => getPaginatedBranchCommitsItemsByNameFactory(deps)({ ...model, limit: 1 })
    ]) {
      const error = await expectToThrow(ask)
      expect(error).to.be.instanceOf(BranchNotFoundError)
    }
    expect(names).to.deep.equal(['bridge', 'bridge'])
  })

  it('can consist of chosen versions only', async () => {
    const version = (id: string) => ({ id, createdAt: new Date('2027-01-01') })
    const pages = getPaginatedBranchCommitsFactory({
      getSpecificBranchCommits: async (versions: { commitId: string }[]) =>
        versions.map(({ commitId }) => version(commitId)),
      getPaginatedBranchCommitsItems: async ({
        filter
      }: {
        filter: { excludeIds?: string[] }
      }) => ({
        commits: ['a', 'b', 'c']
          .filter((id) => !filter.excludeIds?.includes(id))
          .map(version),
        cursor: null
      }),
      getBranchCommitsTotalCount: async () => 3
    } as unknown as Parameters<typeof getPaginatedBranchCommitsFactory>[0])
    const ask = async (filter: object, cursor?: string) => {
      const page = await pages({ branchId: 'model', limit: 2, cursor, filter })
      return { ids: page.items.map(({ id }) => id), count: page.totalCount }
    }

    expect(await ask({})).to.deep.equal({ ids: ['a', 'b'], count: 3 })
    expect(await ask({ priorityIds: ['c'] })).to.deep.equal({
      ids: ['c', 'a'],
      count: 3
    })
    expect(await ask({ priorityIds: ['c'], priorityIdsOnly: true })).to.deep.equal({
      ids: ['c'],
      count: 1
    })
    // they were on the first page already
    expect(
      await ask({ priorityIds: ['c'], priorityIdsOnly: true }, 'cursor')
    ).to.deep.equal({ ids: ['a', 'b'], count: 3 })
  })
})
