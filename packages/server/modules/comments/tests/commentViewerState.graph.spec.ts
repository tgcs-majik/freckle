import { db } from '@/db/knex'
import type { CreateCommentInput } from '@/modules/core/graph/generated/graphql'
import {
  CreateProjectCommentDocument,
  GetCommentViewerStateDocument
} from '@/modules/core/graph/generated/graphql'
import { updateCommentFactory } from '@/modules/comments/repositories/comments'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { buildBasicTestUser, createTestUsers } from '@/test/authHelper'
import type { TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestComment } from '@/test/speckle-helpers/commentHelper'
import type { BasicTestCommit } from '@/test/speckle-helpers/commitHelper'
import { createTestCommit } from '@/test/speckle-helpers/commitHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { RichTextEditor } from '@speckle/shared'
import {
  formatSerializedViewerState,
  SERIALIZED_VIEWER_STATE_VERSION
} from '@speckle/shared/viewer/state'
import { expect } from 'chai'

describe('What the viewer showed when a comment was made', () => {
  const user = buildBasicTestUser()
  let apollo: TestApolloServer
  let project: BasicTestStream
  let model: BasicTestBranch
  let version: BasicTestCommit

  before(async () => {
    await createTestUsers([user])
    apollo = await testApolloServer({ authUserId: user.id })
    project = await createTestStream(buildBasicTestProject(), user)
    model = await createTestBranch({
      branch: buildBasicTestModel(),
      stream: project,
      owner: user
    })
    version = await createTestCommit({
      id: '',
      objectId: '',
      streamId: project.id,
      authorId: user.id,
      branchId: model.id
    })
  })

  const read = async (commentId: string) => {
    const res = await apollo.execute(
      GetCommentViewerStateDocument,
      { projectId: project.id, commentId },
      { assertNoErrors: true }
    )
    return res.data!.project.comment!
  }

  const create = async (input: Partial<CreateCommentInput>) =>
    await apollo.execute(CreateProjectCommentDocument, {
      input: {
        projectId: project.id,
        resourceIdString: `${model.id}@${version.id}`,
        content: { doc: RichTextEditor.convertBasicStringToDocument('text') },
        ...input
      }
    })

  /** A comment with the data that is in the database since an older version */
  const readWithData = async (data: Record<string, unknown> | null) => {
    const comment = await createTestComment({
      userId: user.id,
      projectId: project.id,
      modelId: model.id,
      versionId: version.id
    })
    await updateCommentFactory({ db })(comment.id, { data })
    return await read(comment.id)
  }

  const buildState = () => ({
    projectId: project.id,
    sessionId: 'session',
    viewer: { metadata: { filteringState: { passMin: 0, passMax: 5 } } },
    resources: { request: { resourceIdString: `${model.id}@${version.id}` } },
    ui: {
      camera,
      filters: {
        hiddenObjectIds: ['hidden'],
        isolatedObjectIds: ['isolated'],
        propertyFilters: [
          {
            key: 'level',
            isApplied: true,
            selectedValues: [],
            id: 'filter',
            condition: 'is'
          }
        ]
      },
      sectionBox: {
        min: [1, 1, 1],
        max: [2, 2, 2],
        rotation: [0, 1, 0, 1, 0, 0, 0, 0, 1]
      },
      selection: [7, 8, 9]
    }
  })

  const sectionBox = { min: [1, 1, 1], max: [2, 2, 2] }
  const oldData = {
    camPos: [1, 2, 3, 4, 5, 6, 1, 2],
    filters: {
      hiddenIds: ['hidden'],
      isolatedIds: ['isolated'],
      propertyInfoKey: 'level',
      passMin: 0,
      passMax: 5
    },
    location: { x: 7, y: 8, z: 9 },
    sectionBox,
    selection: null
  }
  /** Old data with every key, and nothing in them */
  const emptyOldData = {
    camPos: null,
    filters: null,
    location: null,
    sectionBox: null,
    selection: null
  }

  /** The whole state that old data turn into */
  const stateFromOldData = (parts: {
    passMin?: number
    passMax?: number
    camera: {
      position: number[]
      target: number[]
      isOrthoProjection: boolean
      zoom: number
    }
    hiddenObjectIds?: string[]
    isolatedObjectIds?: string[]
    propertyKey?: string
    sectionBox?: { min: number[]; max: number[]; rotation: number[] }
    selection?: number[]
  }) => ({
    projectId: project.id,
    sessionId: 'legacy-sessionId',
    viewer: {
      metadata: {
        filteringState: { passMin: parts.passMin, passMax: parts.passMax }
      }
    },
    resources: {
      request: {
        resourceIdString: `${model.id}@${version.id}`,
        threadFilters: { includeArchived: false, loadedVersionsOnly: false }
      }
    },
    ui: {
      threads: {
        openThread: { threadId: null, isTyping: false, newThreadEditor: true }
      },
      spotlightUserSessionId: null,
      explodeFactor: 0,
      filters: {
        isolatedObjectIds: parts.isolatedObjectIds || [],
        hiddenObjectIds: parts.hiddenObjectIds || [],
        selectedObjectApplicationIds: {},
        propertyFilters: [
          {
            key: parts.propertyKey || null,
            isApplied: true,
            id: 'legacy-filter',
            selectedValues: [],
            condition: 'is'
          }
        ],
        activeColorFilterId: null,
        filterLogic: 'all'
      },
      camera: parts.camera,
      viewMode: {
        mode: 0,
        edgesColor: 0,
        edgesEnabled: true,
        outlineOpacity: 0.75,
        edgesWeight: 1
      },
      sectionBox: parts.sectionBox || null,
      lightConfig: {},
      selection: parts.selection || null,
      diff: { command: null, mode: 1, time: 0.5 },
      measurement: { enabled: false, options: null, measurements: [] }
    }
  })
  const camera = {
    position: [1, 2, 3],
    target: [4, 5, 6],
    isOrthoProjection: true,
    zoom: 2
  }
  const noCamera = {
    position: [0, 0, 0],
    target: [0, 0, 0],
    isOrthoProjection: false,
    zoom: 1
  }

  it('is kept with the comment', async () => {
    const viewerState = buildState()
    const res = await create({ viewerState })
    expect(res).to.not.haveGraphQLErrors()

    const comment = await read(res.data!.commentMutations.create.id)
    expect(comment.viewerState).to.deep.equal(formatSerializedViewerState(viewerState))
  })

  it('can still be read by clients that know only the old format', async () => {
    const viewerState = buildState()
    const { data } = await readWithData({
      version: SERIALIZED_VIEWER_STATE_VERSION,
      state: viewerState
    })
    expect(data).to.deep.equal({
      ...oldData,
      filters: { ...oldData.filters, sectionBox: viewerState.ui.sectionBox },
      sectionBox: viewerState.ui.sectionBox
    })
  })

  it('can be read in the old format with nothing in it', async () => {
    const { ui, ...state } = buildState()
    const { data } = await readWithData({
      version: SERIALIZED_VIEWER_STATE_VERSION,
      state: {
        ...state,
        viewer: {},
        ui: { camera: { ...ui.camera, isOrthoProjection: false, zoom: 0 } }
      }
    })
    const sectionBox = {
      min: [0, 0, 0],
      max: [0, 0, 0],
      rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1]
    }
    expect(data).to.deep.equal({
      camPos: [1, 2, 3, 4, 5, 6, 0, 1],
      filters: {
        hiddenIds: [],
        isolatedIds: [],
        propertyInfoKey: null,
        passMin: null,
        passMax: null,
        sectionBox
      },
      // Where the camera looks at
      location: { x: 4, y: 5, z: 6 },
      sectionBox,
      selection: null
    })
  })

  it('may be missing', async () => {
    const res = await create({})
    expect(res).to.not.haveGraphQLErrors()
    expect(await read(res.data!.commentMutations.create.id)).to.deep.equal({
      data: null,
      viewerState: null
    })
  })

  it('must be about something that exists', async () => {
    expect(await create({ resourceIdString: 'aaaaaaaaaa' })).to.haveGraphQLErrors(
      "doesn't resolve to any valid resources"
    )
  })

  it('is nothing if nobody knows its format', async () => {
    const nothing = { data: null, viewerState: null }
    expect(await readWithData({ other: 1 })).to.deep.equal(nothing)
    // Only some of the keys of the old format
    expect(await readWithData({ camPos: [], filters: {} })).to.deep.equal(nothing)
  })

  it('can be read from the old format', async () => {
    const { data, viewerState } = await readWithData(oldData)
    expect(data).to.deep.equal(oldData)
    expect(viewerState).to.deep.equal(
      stateFromOldData({
        passMin: 0,
        passMax: 5,
        camera,
        hiddenObjectIds: ['hidden'],
        isolatedObjectIds: ['isolated'],
        propertyKey: 'level',
        sectionBox: { ...sectionBox, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
        selection: [7, 8, 9]
      })
    )
  })

  it('can be read from the old format with the section box in the filters', async () => {
    const rotation = [0, 1, 0, 1, 0, 0, 0, 0, 1]
    const { viewerState } = await readWithData({
      ...emptyOldData,
      filters: { sectionBox: { rotation } }
    })
    expect(viewerState).to.deep.equal(
      stateFromOldData({
        camera: noCamera,
        sectionBox: { min: [0, 0, 0], max: [0, 0, 0], rotation }
      })
    )
  })

  it('can be read from the old format with nothing in it', async () => {
    const { data, viewerState } = await readWithData(emptyOldData)
    expect(data).to.deep.equal({
      camPos: [],
      filters: {},
      location: {},
      sectionBox: null,
      selection: null
    })
    expect(viewerState).to.deep.equal(stateFromOldData({ camera: noCamera }))
  })
})
