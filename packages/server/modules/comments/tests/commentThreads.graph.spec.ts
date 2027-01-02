import type { ProjectCommentsFilter } from '@/modules/core/graph/generated/graphql'
import {
  ArchiveProjectCommentDocument,
  CreateProjectCommentReplyDocument,
  GetCommentCountsDocument,
  GetCommentThreadDocument,
  GetModelCommentThreadsDocument,
  GetProjectCommentThreadsDocument,
  GetVersionCommentThreadsDocument,
  MarkProjectCommentViewedDocument
} from '@/modules/core/graph/generated/graphql'
import { Roles } from '@/modules/core/helpers/mainConstants'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { addToStream, createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'
import { invert } from 'lodash-es'

type Page = { limit?: number; cursor?: string | null }
type Collection = {
  totalCount: number
  cursor?: string | null
  items: { id: string }[]
}

describe('Comment threads', () => {
  const owner = buildBasicTestUser({ name: 'owner' })
  const contributor = buildBasicTestUser({ name: 'contributor' })
  const reader = buildBasicTestUser({ name: 'reader' })
  let apollo: TestApolloServer
  let project: BasicTestStream
  let house: BasicTestBranch
  let roof: BasicTestBranch
  let empty: BasicTestBranch
  let oldHouse: BasicTestCommit
  let newHouse: BasicTestCommit
  let newRoof: BasicTestCommit
  /** The IDs of the threads, from old to new */
  const threads = { oldHouse: '', newHouse: '', archived: '', roof: '', object: '' }
  /** The replies to the thread about the new house */
  let replies: string[]

  const as = (user: BasicTestUser) => ({ authUserId: user.id })

  const reply = async (user: BasicTestUser) => {
    const res = await apollo.execute(
      CreateProjectCommentReplyDocument,
      {
        input: {
          projectId: project.id,
          threadId: threads.newHouse,
          content: { doc: RichTextEditor.convertBasicStringToDocument('reply') }
        }
      },
      { ...as(user), assertNoErrors: true }
    )
    return res.data!.commentMutations.reply.id
  }

  before(async () => {
    await createTestUsers([owner, contributor, reader])
    apollo = await testApolloServer({ authUserId: owner.id })
    project = await createTestStream(buildBasicTestProject({ isPublic: false }), owner)
    await addToStream(project, contributor, Roles.Stream.Contributor)
    await addToStream(project, reader, Roles.Stream.Reviewer)

    const createModel = async (name: string) =>
      await createTestBranch({
        branch: buildBasicTestModel({ name }),
        stream: project,
        owner
      })
    const createVersion = async (model: BasicTestBranch) =>
      await createTestCommit({
        id: '',
        objectId: '',
        streamId: project.id,
        authorId: owner.id,
        branchId: model.id
      })
    house = await createModel('house')
    roof = await createModel('house/roof')
    empty = await createModel('empty')
    oldHouse = await createVersion(house)
    newHouse = await createVersion(house)
    newRoof = await createVersion(roof)

    let minute = 0
    const createThread = async (
      target: { modelId: string; versionId: string } | { objectId: string },
      author = owner
    ) => {
      const comment = await createTestComment({
        userId: author.id,
        projectId: project.id,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute++)),
        ...target
      })
      return comment.id
    }
    threads.oldHouse = await createThread({ modelId: house.id, versionId: oldHouse.id })
    threads.newHouse = await createThread({ modelId: house.id, versionId: newHouse.id })
    threads.archived = await createThread({ modelId: house.id, versionId: newHouse.id })
    threads.roof = await createThread(
      { modelId: roof.id, versionId: newRoof.id },
      contributor
    )
    threads.object = await createThread({ objectId: newRoof.objectId })
    await apollo.execute(
      ArchiveProjectCommentDocument,
      { input: { projectId: project.id, commentId: threads.archived, archived: true } },
      { assertNoErrors: true }
    )
    replies = [await reply(contributor), await reply(contributor), await reply(owner)]
  })

  /** With the names of the threads instead of their IDs */
  const named = ({ items, totalCount, cursor }: Collection) => ({
    names: items.map(({ id }) => invert(threads)[id]),
    totalCount,
    cursor
  })

  describe('of a project', () => {
    const read = async (filter?: ProjectCommentsFilter, page?: Page, user = owner) => {
      const res = await apollo.execute(
        GetProjectCommentThreadsDocument,
        { projectId: project.id, filter, ...page },
        { ...as(user), assertNoErrors: true }
      )
      return res.data!.project.commentThreads
    }
    const threadsWith = async (filter?: ProjectCommentsFilter, page?: Page) => {
      const collection = await read(filter, page)
      return {
        ...named(collection),
        totalArchivedCount: collection.totalArchivedCount
      }
    }

    const filters: {
      what: string
      filter: () => ProjectCommentsFilter | undefined
      names: string[]
      archived: number
    }[] = [
      {
        what: 'are all there, but for the archived ones',
        filter: () => undefined,
        names: ['object', 'roof', 'newHouse', 'oldHouse'],
        archived: 1
      },
      {
        what: 'can include the archived ones',
        filter: () => ({ includeArchived: true }),
        names: ['object', 'roof', 'archived', 'newHouse', 'oldHouse'],
        archived: 1
      },
      {
        what: 'can be those of a model, whatever the version',
        filter: () => ({ resourceIdString: `${house.id}@${oldHouse.id}` }),
        names: ['newHouse', 'oldHouse'],
        archived: 1
      },
      {
        what: 'can be those of the newest version of a model',
        filter: () => ({ resourceIdString: house.id, loadedVersionsOnly: true }),
        names: ['newHouse'],
        archived: 1
      },
      {
        what: 'can be those of one version',
        filter: () => ({
          resourceIdString: `${house.id}@${oldHouse.id}`,
          loadedVersionsOnly: true
        }),
        names: ['oldHouse'],
        archived: 0
      },
      {
        what: 'can be those of several models',
        filter: () => ({
          resourceIdString: `${house.id}@${oldHouse.id},${roof.id}`,
          loadedVersionsOnly: true
        }),
        names: ['roof', 'oldHouse'],
        archived: 0
      },
      {
        what: 'can be those of a folder of models',
        filter: () => ({ resourceIdString: '$House/' }),
        names: ['roof'],
        archived: 0
      },
      {
        what: 'are not those of a folder with a similar name',
        filter: () => ({ resourceIdString: '$h_use' }),
        names: [],
        archived: 0
      },
      {
        what: 'can be those of an object',
        filter: () => ({ resourceIdString: newRoof.objectId }),
        names: ['object'],
        archived: 0
      },
      {
        what: 'can be those of a model without versions, so none',
        filter: () => ({ resourceIdString: empty.id }),
        names: [],
        archived: 0
      },
      {
        what: 'can be those of the newest version of a model without versions, so none',
        filter: () => ({ resourceIdString: empty.id, loadedVersionsOnly: true }),
        names: [],
        archived: 0
      }
    ]
    filters.forEach(({ what, filter, names, archived }) => {
      it(what, async () => {
        const res = await threadsWith(filter())
        expect(res.names).to.deep.equal(names)
        expect(res.totalCount).to.equal(names.length)
        expect(res.totalArchivedCount).to.equal(archived)
      })
    })

    it('come in pages', async () => {
      const first = await threadsWith(undefined, { limit: 3 })
      expect(first.names).to.deep.equal(['object', 'roof', 'newHouse'])
      const second = await threadsWith(undefined, { limit: 3, cursor: first.cursor })
      expect(second.names).to.deep.equal(['oldHouse'])
      const third = await threadsWith(undefined, { limit: 3, cursor: second.cursor })
      expect(third).to.deep.equal({
        names: [],
        totalCount: 4,
        totalArchivedCount: 1,
        cursor: null
      })
    })

    it('know what they are about, and whether somebody has seen them', async () => {
      const { items } = await read(undefined, undefined, contributor)
      const about = (resourceId: string, resourceType = 'commit') => [
        { resourceId, resourceType }
      ]
      expect(
        items.map(({ resources, viewedAt }) => [resources, !!viewedAt])
      ).to.deep.equal([
        [about(newRoof.objectId, 'object'), false],
        [about(newRoof.id), true],
        [about(newHouse.id), false],
        [about(oldHouse.id), false]
      ])
    })

    it('can be only counted', async () => {
      expect(await threadsWith(undefined, { limit: 0 })).to.deep.equal({
        names: [],
        totalCount: 4,
        totalArchivedCount: 1,
        cursor: null
      })
    })
  })

  const places: {
    what: string
    threadsWith: (page?: Page) => Promise<Collection>
    names: string[]
  }[] = [
    {
      what: 'a model',
      threadsWith: async (page) => {
        const res = await apollo.execute(
          GetModelCommentThreadsDocument,
          { projectId: project.id, modelId: house.id, ...page },
          { assertNoErrors: true }
        )
        return res.data!.project.model.commentThreads
      },
      names: ['newHouse', 'oldHouse']
    },
    {
      what: 'a version',
      threadsWith: async (page) => {
        const res = await apollo.execute(
          GetVersionCommentThreadsDocument,
          { projectId: project.id, versionId: newHouse.id, ...page },
          { assertNoErrors: true }
        )
        return res.data!.project.version.commentThreads
      },
      names: ['newHouse']
    }
  ]
  places.forEach(({ what, threadsWith, names }) => {
    describe(`of ${what}`, () => {
      it('come in pages, without the archived ones', async () => {
        const totalCount = names.length
        let cursor: string | null | undefined
        for (const name of names) {
          const page = named(await threadsWith({ limit: 1, cursor }))
          expect(page.names).to.deep.equal([name])
          expect(page.totalCount).to.equal(totalCount)
          cursor = page.cursor
        }
        const last = named(await threadsWith({ limit: 1, cursor }))
        expect(last).to.deep.equal({ names: [], totalCount, cursor: null })
      })

      it('can be only counted', async () => {
        expect(named(await threadsWith({ limit: 0 }))).to.deep.equal({
          names: [],
          totalCount: names.length,
          cursor: null
        })
      })
    })
  })

  describe('read one at a time', () => {
    const read = async (threadId: string, user = owner) => {
      const res = await apollo.execute(
        GetCommentThreadDocument,
        { projectId: project.id, threadId },
        { ...as(user), assertNoErrors: true }
      )
      return { ...res.data!.project.comment!, can: res.data!.project.permissions }
    }

    it('have their author and their replies', async () => {
      const thread = await read(threads.newHouse)
      expect(thread.author.id).to.equal(owner.id)
      expect(thread.hasParent).to.be.false
      expect(thread.parent).to.be.null

      expect(thread.replies.totalCount).to.equal(3)
      expect(thread.replyCount.totalCount).to.equal(3)
      expect(thread.replies.items).to.have.deep.members(
        replies.map((id) => ({
          id,
          hasParent: true,
          parent: { id: threads.newHouse }
        }))
      )
      expect(thread.replyAuthors.totalCount).to.equal(2)
      expect(thread.replyAuthors.items).to.have.length(1)
      expect(thread.replyAuthors.items[0].id).to.be.oneOf([owner.id, contributor.id])
    })

    it('can have no replies', async () => {
      const thread = await read(threads.roof)
      expect(thread.replies).to.deep.equal({ totalCount: 0, items: [] })
      expect(thread.replyCount.totalCount).to.equal(0)
      expect(thread.replyAuthors).to.deep.equal({ totalCount: 0, items: [] })
    })

    it('know what they are about', async () => {
      const { resources, viewerResources } = await read(threads.newHouse)
      expect(resources).to.deep.equal([
        { resourceId: newHouse.id, resourceType: 'commit' }
      ])
      expect(viewerResources).to.deep.equal([
        { modelId: house.id, versionId: newHouse.id, objectId: newHouse.objectId }
      ])
    })

    it('know who has seen them', async () => {
      const seenAt = async (user: BasicTestUser) =>
        (await read(threads.roof, user)).viewedAt
      expect(await seenAt(contributor)).to.be.ok
      expect(await seenAt(owner)).to.be.null

      const input = { projectId: project.id, commentId: threads.roof }
      const { data } = await apollo.execute(
        MarkProjectCommentViewedDocument,
        { input },
        { ...as(owner), assertNoErrors: true }
      )
      expect(data!.commentMutations.markViewed).to.be.true
      expect(await seenAt(owner)).to.be.ok
    })

    it('can be archived by their author and by the owner of the project', async () => {
      const canArchive = async (user: BasicTestUser) =>
        (await read(threads.roof, user)).permissions.canArchive.authorized
      expect(await canArchive(contributor)).to.be.true
      expect(await canArchive(owner)).to.be.true
      expect(await canArchive(reader)).to.be.false
    })

    it('can be made by everybody in a project', async () => {
      const { can } = await read(threads.roof, reader)
      expect(can.canCreateComment.authorized).to.be.true
      expect(can.canBroadcastActivity.authorized).to.be.true
    })
  })

  it('are counted for a project and for a version', async () => {
    const { data } = await apollo.execute(
      GetCommentCountsDocument,
      { projectId: project.id, versionId: newHouse.id },
      { assertNoErrors: true }
    )
    expect(data!.stream!.commentCount).to.equal(4)
    expect(data!.stream!.commit!.commentCount).to.equal(1)
  })
})
