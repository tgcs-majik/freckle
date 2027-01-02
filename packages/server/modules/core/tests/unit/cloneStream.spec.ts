import type { Branch } from '@/modules/core/domain/branches/types'
import type { Commit } from '@/modules/core/domain/commits/types'
import type { CommentLinkRecord, CommentRecord } from '@/modules/comments/helpers/types'
import { StreamCloneError } from '@/modules/core/errors/stream'
import type { StreamWithOptionalRole } from '@/modules/core/repositories/streams'
import type { UserWithOptionalRole } from '@/modules/core/repositories/users'
import { cloneStreamFactory } from '@/modules/core/services/streams/clone'
import { expectToThrow } from '@/test/assertionHelper'
import type { Knex } from 'knex'
import { expect } from 'chai'

const source = {
  id: 'source',
  name: 'Project',
  description: null,
  visibility: 'private'
} as unknown as StreamWithOptionalRole
const user = { id: 'user' } as UserWithOptionalRole

describe('Cloning a project @core', () => {
  /** Clones a project with one model, one version and one thread with a reply */
  const clone = async (
    params: {
      project?: StreamWithOptionalRole | null
      user?: UserWithOptionalRole | null
      parentComment?: string
      versionOfModel?: string
      links?: CommentLinkRecord[]
    } = {}
  ) => {
    const links: CommentLinkRecord[] = []
    const versions: string[] = []
    const threads: string[] = []
    const events: string[] = []
    const db = { raw: async () => {} } as unknown as Knex

    async function* once<T>(...items: T[]) {
      yield items
    }

    const project = await cloneStreamFactory({
      getStream: async () =>
        (params.project === undefined ? source : params.project) ?? undefined,
      getUser: async () => (params.user === undefined ? user : params.user),
      newProjectDb: db,
      sourceProjectDb: db,
      createStream: async (stream) =>
        ({ ...source, ...stream } as unknown as StreamWithOptionalRole),
      storeProjectRole: async () => {},
      insertCommits: async (added) => {
        versions.push(...added.map(({ id }) => id))
        return []
      },
      getBatchedStreamCommits: () => once({ id: 'version' } as Commit),
      insertStreamCommits: async () => [],
      getBatchedStreamBranches: () => once({ id: 'model' } as Branch),
      insertBranches: async () => [],
      getBatchedBranchCommits: () =>
        once({
          branchId: 'model',
          commitId: params.versionOfModel ?? 'version',
          streamId: 'source'
        }),
      insertBranchCommits: async () => [],
      getBatchedStreamComments: (_id, options) =>
        once(
          (options?.withParentCommentOnly
            ? { id: 'reply', parentComment: params.parentComment ?? 'thread' }
            : { id: 'thread', parentComment: null }) as CommentRecord
        ),
      insertComments: async (added) => {
        threads.push(...added.map(({ id }) => id as string))
        return []
      },
      getCommentLinks: async () => params.links ?? [],
      insertCommentLinks: async (added) => {
        links.push(...added)
        return added
      },
      emitEvent: async ({ eventName }) => {
        events.push(eventName)
      }
    })('user', 'source')

    return { project, links, versions, threads, events }
  }

  const link = (
    resourceType: CommentLinkRecord['resourceType'],
    resourceId: string,
    commentId = 'thread'
  ): CommentLinkRecord => ({ commentId, resourceType, resourceId })

  it('leads the links of comments to the new project', async () => {
    const { project, links, versions, threads, events } = await clone({
      links: [
        link('stream', 'source'),
        link('stream', 'another'),
        link('object', 'object'),
        link('commit', 'version'),
        link('comment', 'thread', 'reply')
      ]
    })

    const [version] = versions
    const [thread, reply] = threads
    const old = ['source', 'version', 'thread', 'reply']
    for (const id of [project.id, version, thread, reply])
      expect(id).to.be.a('string').and.to.not.be.oneOf(old)
    expect(links).to.deep.equal([
      link('stream', project.id, thread),
      link('stream', 'another', thread),
      link('object', 'object', thread),
      link('commit', version, thread),
      link('comment', thread, reply)
    ])
    expect(events).to.have.length(1)
  })

  const refusals = [
    {
      why: 'the project does not exist',
      params: { project: null },
      message: 'Clonable source stream not found'
    },
    {
      why: 'the project is in another region',
      params: { project: { ...source, regionKey: 'region' } },
      message: 'Cloning of multiregion streams is not currently supported'
    },
    {
      why: 'the user does not exist',
      params: { user: null },
      message: 'Clone target user not found'
    },
    {
      why: 'a model has a version that is not in the project',
      params: { versionOfModel: 'gone' },
      message: 'Unexpected missing branch or commit mapping'
    },
    {
      why: 'a reply has no thread',
      params: { parentComment: 'gone' },
      message: 'Unexpected missing comment mapping'
    },
    {
      why: 'a link is of an unknown comment',
      params: { links: [link('object', 'object', 'gone')] },
      message: 'Mismatched comment_links source comment'
    },
    {
      why: 'a link leads to an unknown comment',
      params: { links: [link('comment', 'gone')] },
      message: 'Mismatched comment_links target comment'
    },
    {
      why: 'a link leads to an unknown version',
      params: { links: [link('commit', 'gone')] },
      message: 'Mismatched comment_links target commit'
    }
  ]
  refusals.forEach(({ why, params, message }) => {
    it(`fails if ${why}`, async () => {
      const error = await expectToThrow(() => clone(params))
      expect(error).to.be.instanceOf(StreamCloneError)
      expect(error.message).to.include(message)
    })
  })
})
