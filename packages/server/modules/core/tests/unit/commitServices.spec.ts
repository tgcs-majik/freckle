import type { Branch } from '@/modules/core/domain/branches/types'
import type { CommitWithStreamBranchMetadata } from '@/modules/core/domain/commits/types'
import {
  CommitBatchUpdateError,
  CommitCreateError,
  CommitDeleteError,
  CommitInvalidAccessError,
  CommitUpdateError
} from '@/modules/core/errors/commit'
import type { StreamWithOptionalRole } from '@/modules/core/repositories/streams'
import {
  batchDeleteCommitsFactory,
  batchMoveCommitsFactory
} from '@/modules/core/services/commit/batchCommitActions'
import {
  createCommitByBranchIdFactory,
  deleteCommitAndNotifyFactory,
  updateCommitAndNotifyFactory
} from '@/modules/core/services/commit/management'
import { expectToThrow } from '@/test/assertionHelper'
import type { StreamRoles } from '@speckle/shared'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

const never = async () => {
  throw new Error('This must not be used')
}
const broken = async () => {
  throw new Error('The database is gone')
}

const commit = (id: string, streamId = 'project') =>
  ({
    id,
    streamId,
    author: 'author',
    branchId: 'model'
  } as CommitWithStreamBranchMetadata)
const project = (role?: StreamRoles, id = 'project') =>
  ({ id, role } as StreamWithOptionalRole)
const model = { id: 'model', name: 'main' } as Branch

describe('Refused changes of commits @core', () => {
  it('a commit is only made in a model that exists', async () => {
    const error = await expectToThrow(() =>
      createCommitByBranchIdFactory({
        createCommit: never,
        getObject: never,
        getBranchById: async () => undefined,
        insertStreamCommits: never,
        insertBranchCommits: never,
        markCommitBranchUpdated: never,
        emitEvent: never
      })({
        streamId: 'project',
        branchId: 'gone',
        objectId: 'object',
        authorId: 'author',
        message: null,
        sourceApplication: null,
        parents: null,
        totalChildrenCount: 1
      })
    )

    expect(error).to.be.instanceOf(CommitCreateError)
    expect(error.message).to.include('Failed to find branch with id gone')
  })

  it('a commit is only made of an object that exists', async () => {
    const error = await expectToThrow(() =>
      createCommitByBranchIdFactory({
        createCommit: never,
        getObject: async () => undefined,
        getBranchById: never,
        insertStreamCommits: never,
        insertBranchCommits: never,
        markCommitBranchUpdated: never,
        emitEvent: never
      })({
        streamId: 'project',
        branchId: 'model',
        objectId: 'gone',
        authorId: 'author',
        message: null,
        sourceApplication: null,
        parents: null
      })
    )

    expect(error).to.be.instanceOf(CommitCreateError)
    expect(error.message).to.include("Couldn't find commit object")
  })

  describe('updating a commit', () => {
    const update = (
      found: {
        commit?: CommitWithStreamBranchMetadata
        project?: StreamWithOptionalRole
      },
      userId: string
    ) =>
      updateCommitAndNotifyFactory({
        getCommit: async () => found.commit,
        getStream: never,
        getCommitStream: async () =>
          found.project && { ...found.project, commitId: 'commit' },
        getStreamBranchByName: never,
        getCommitBranch: async () => ({ ...model, commitId: 'commit' }),
        switchCommitBranch: never,
        updateCommit: async (_id, change) => ({ ...commit('commit'), ...change }),
        markCommitBranchUpdated: async () => model,
        emitEvent: async () => {}
      })({ projectId: 'project', versionId: 'commit', message: 'new' }, userId)

    const refusals = [
      { found: {}, message: "Can't update nonexistant commit" },
      { found: { commit: commit('commit') }, message: "Can't resolve commit stream" },
      {
        found: { commit: commit('commit'), project: project(Roles.Stream.Contributor) },
        message: 'Only the author of a commit or a stream owner may update it'
      }
    ]
    refusals.forEach(({ found, message }) => {
      it(`is refused with "${message}"`, async () => {
        const error = await expectToThrow(() => update(found, 'another'))
        expect(error).to.be.instanceOf(CommitUpdateError)
        expect(error.message).to.include(message)
      })
    })

    it('is for its author, and for an owner of the project', async () => {
      const found = {
        commit: commit('commit'),
        project: project(Roles.Stream.Contributor)
      }
      expect((await update(found, 'author')).message).to.equal('new')
      expect(
        (await update({ ...found, project: project(Roles.Stream.Owner) }, 'another'))
          .message
      ).to.equal('new')
    })
  })

  it('a commit is only deleted if it exists', async () => {
    const error = await expectToThrow(() =>
      deleteCommitAndNotifyFactory({
        getCommit: async () => undefined,
        markCommitBranchUpdated: never,
        deleteCommit: never,
        emitEvent: never
      })('gone', 'project', 'author')
    )

    expect(error).to.be.instanceOf(CommitDeleteError)
    expect(error.message).to.include("Couldn't delete nonexistant commit")
  })
})

describe('Refused changes of several commits @core', () => {
  const two = [commit('one'), commit('two')]
  const change = (params: {
    commits?: CommitWithStreamBranchMetadata[]
    projects?: StreamWithOptionalRole[]
    userId?: string
    model?: Branch
  }) => {
    const { commits = two, projects = [project()], userId = 'author' } = params
    const input = { projectId: 'project', versionIds: ['one', 'two'] }
    const found = {
      getCommits: async () => commits,
      getStreams: async () => projects,
      emitEvent: never
    }

    return {
      move: () =>
        batchMoveCommitsFactory({
          ...found,
          getStreamBranchByName: async () => params.model ?? null,
          createBranch: never,
          moveCommitsToBranch: broken
        })({ ...input, targetModelName: 'target' }, userId),
      remove: () =>
        batchDeleteCommitsFactory({ ...found, deleteCommits: broken })(input, userId)
    }
  }

  const refusals = [
    {
      why: 'nobody is signed in',
      params: { userId: '' },
      type: CommitInvalidAccessError,
      message: 'User must be authenticate to operate with commits'
    },
    {
      why: 'a commit does not exist',
      params: { commits: [commit('one')] },
      type: CommitBatchUpdateError,
      message: 'At least one of the commits does not exist'
    },
    {
      why: 'another commit was found',
      params: { commits: [commit('one'), commit('three')] },
      type: CommitBatchUpdateError,
      message: 'At least one of the commits does not exist'
    },
    {
      why: 'the project does not exist',
      params: { projects: [] },
      type: CommitBatchUpdateError,
      message: "At least one commit stream wasn't found"
    },
    {
      why: 'another project was found',
      params: { projects: [project(Roles.Stream.Owner, 'another')] },
      type: CommitBatchUpdateError,
      message: "At least one commit stream wasn't found"
    },
    {
      why: 'the commits are of somebody else',
      params: { userId: 'another', projects: [project(Roles.Stream.Contributor)] },
      type: CommitInvalidAccessError,
      message: 'To operate on these commits you must either own them or their streams'
    }
  ]
  refusals.forEach(({ why, params, type, message }) => {
    it(`they are neither moved nor deleted if ${why}`, async () => {
      const { move, remove } = change(params)
      for (const run of [move, remove]) {
        const error = await expectToThrow(run)
        expect(error).to.be.instanceOf(type)
        expect(error.message).to.include(message)
      }
    })
  })

  it('they are not moved if they are of different projects', async () => {
    const { move } = change({
      commits: [commit('one'), commit('two', 'second')],
      projects: [project(), project(undefined, 'second')]
    })
    const error = await expectToThrow(move)
    expect(error).to.be.instanceOf(CommitBatchUpdateError)
    expect(error.message).to.include('Commits belong to different streams')
  })

  it('they are not moved to a new model by who may not make one', async () => {
    for (const role of [undefined, Roles.Stream.Reviewer]) {
      const error = await expectToThrow(change({ projects: [project(role)] }).move)
      expect(error).to.be.instanceOf(CommitBatchUpdateError)
      expect(error.message).to.include('does not have the rights to create a new one')
    }
  })

  it('tell why it failed, and send no news about it', async () => {
    const { move, remove } = change({ model })
    for (const [run, message] of [
      [move, 'Batch commit move failed'],
      [remove, 'Batch commit delete failed']
    ] as const) {
      const error = await expectToThrow(run)
      expect(error).to.be.instanceOf(CommitBatchUpdateError)
      expect(error.message).to.include(message).and.to.include('The database is gone')
    }
  })
})
