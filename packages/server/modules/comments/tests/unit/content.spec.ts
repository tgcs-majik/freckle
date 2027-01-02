import {
  commentTextToRawString,
  ensureCommentSchema
} from '@/modules/comments/services/commentTextService'
import { isLegacyData } from '@/modules/comments/services/data'
import { createCommentFactory } from '@/modules/comments/services/index'
import { getPaginatedProjectCommentsFactory } from '@/modules/comments/services/retrieval'
import type { CommentCreateInput } from '@/modules/core/graph/generated/graphql'
import type { SmartTextEditorValueSchema } from '@/modules/core/services/richTextEditorService'
import { ResourceMismatch, RichTextParseError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import { RichTextEditor } from '@speckle/shared'
import { expect } from 'chai'
import { omit } from 'lodash-es'

const never = async () => {
  throw new Error('This must not be used')
}

describe('Content of comments @comments', () => {
  it('has a text, or none', () => {
    expect(commentTextToRawString(null)).to.equal(null)
    expect(commentTextToRawString('Hello')).to.equal('Hello')
    expect(() =>
      ensureCommentSchema({ some: 'thing' } as unknown as SmartTextEditorValueSchema)
    ).to.throw(RichTextParseError, 'Unexpected comment schema format')
  })

  it('is of the old kind if all parts of that are there', () => {
    const old = {
      camPos: [],
      filters: {},
      location: {},
      sectionBox: null,
      selection: null
    }
    expect(isLegacyData(old)).to.equal(true)
    for (const other of [null, 'text', {}, omit(old, 'selection')]) {
      expect(isLegacyData(other)).to.equal(false)
    }
  })

  it('belongs to the project that is named', async () => {
    const error = await expectToThrow(() =>
      createCommentFactory({
        checkStreamResourcesAccess: never,
        validateInputAttachments: never,
        insertComments: never,
        insertCommentLinks: never,
        deleteComment: never,
        markCommentViewed: never,
        emitEvent: never,
        getViewerResourcesFromLegacyIdentifiers: never
      })({
        userId: 'user',
        input: {
          streamId: 'project',
          resources: [{ resourceId: 'another', resourceType: 'stream' }],
          text: RichTextEditor.convertBasicStringToDocument('Hello'),
          data: {},
          blobIds: []
        } as CommentCreateInput
      })
    )
    expect(error).to.be.instanceOf(ResourceMismatch)
  })

  it('is counted once if only archived comments are asked for', async () => {
    const count = async (archivedOnly: boolean) => {
      const counted: boolean[] = []
      const { totalCount, totalArchivedCount } =
        await getPaginatedProjectCommentsFactory({
          resolvePaginatedProjectCommentsLatestModelResources: never,
          getPaginatedProjectCommentsPage: async () => ({ items: [], cursor: null }),
          getPaginatedProjectCommentsTotalCount: async ({ filter }) => {
            counted.push(!!filter?.archivedOnly)
            return filter?.archivedOnly ? 2 : 5
          }
        })({ projectId: 'project', filter: { archivedOnly } })
      return { counted, totalCount, totalArchivedCount }
    }

    expect(await count(false)).to.deep.equal({
      counted: [false, true],
      totalCount: 5,
      totalArchivedCount: 2
    })
    expect(await count(true)).to.deep.equal({
      counted: [true],
      totalCount: 2,
      totalArchivedCount: 2
    })
  })
})
