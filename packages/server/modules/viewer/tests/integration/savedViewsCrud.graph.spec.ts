import type {
  CanCreateSavedViewQueryVariables,
  CreateSavedViewGroupMutationVariables
} from '@/modules/core/graph/generated/graphql'
import {
  CanCreateSavedViewDocument,
  CreateSavedViewGroupDocument
} from '@/modules/core/graph/generated/graphql'
import {
  buildBasicTestModel,
  buildBasicTestProject
} from '@/modules/core/tests/helpers/creation'
import { ForbiddenError } from '@/modules/shared/errors'
import { getFeatureFlags } from '@/modules/shared/helpers/envHelper'
import type { FactoryResultOf } from '@/modules/shared/helpers/factory'
import { createSavedViewFactory } from '@/modules/viewer/tests/helpers/graphql'
import { fakeScreenshot } from '@/modules/viewer/tests/helpers/savedViews'
import type { BasicTestUser } from '@/test/authHelper'
import { buildBasicTestUser, createTestUser } from '@/test/authHelper'
import type { ExecuteOperationOptions, TestApolloServer } from '@/test/graphqlHelper'
import { testApolloServer } from '@/test/graphqlHelper'
import type { BasicTestBranch } from '@/test/speckle-helpers/branchHelper'
import { createTestBranch } from '@/test/speckle-helpers/branchHelper'
import type { BasicTestStream } from '@/test/speckle-helpers/streamHelper'
import { createTestStream } from '@/test/speckle-helpers/streamHelper'
import { WorkspaceNoAccessError } from '@speckle/shared/authz'
import * as ViewerRoute from '@speckle/shared/viewer/route'
import * as ViewerState from '@speckle/shared/viewer/state'
import { expect } from 'chai'
import { merge } from 'lodash-es'
import type { PartialDeep } from 'type-fest'

const { FF_WORKSPACES_MODULE_ENABLED, FF_SAVED_VIEWS_ENABLED } = getFeatureFlags()

const fakeViewerState = (overrides?: PartialDeep<ViewerState.SerializedViewerState>) =>
  merge(
    {},
    ViewerState.formatSerializedViewerState({
      projectId: 'fake-project-id',
      resources: {
        request: {
          resourceIdString: 'a,b,c'
        }
      },
      ui: {
        camera: {
          position: [0, 0, 0],
          target: [0, 0, 0]
        }
      }
    }),
    overrides || {}
  )

;(FF_SAVED_VIEWS_ENABLED ? describe : describe.skip)('Saved Views GraphQL CRUD', () => {
  let me: BasicTestUser
  let myProject: BasicTestStream
  let myLackingProject: BasicTestStream
  let myModel1: BasicTestBranch

  let apollo: TestApolloServer

  const createSavedView: FactoryResultOf<typeof createSavedViewFactory> = (...args) =>
    createSavedViewFactory({ apollo })(...args)

  const createSavedViewGroup = (
    input: CreateSavedViewGroupMutationVariables,
    options?: ExecuteOperationOptions
  ) => apollo.execute(CreateSavedViewGroupDocument, input, options)

  const canCreateSavedView = (
    input: CanCreateSavedViewQueryVariables,
    options?: ExecuteOperationOptions
  ) => apollo.execute(CanCreateSavedViewDocument, input, options)

  const model1ResourceIds = () => ViewerRoute.resourceBuilder().addModel(myModel1.id)

  before(async () => {
    const userCreate = await Promise.all([
      createTestUser(buildBasicTestUser({ name: 'me' }))
    ])
    me = userCreate[0]

    const projectCreate = await Promise.all([
      createTestStream(
        buildBasicTestProject({
          // non-workspaced project
          workspaceId: undefined
        }),
        me
      ),
      createTestStream(buildBasicTestProject(), me)
    ])
    myLackingProject = projectCreate[0]
    myProject = projectCreate[1]

    const modelCreate = await Promise.all([
      createTestBranch({
        branch: buildBasicTestModel(),
        stream: myProject,
        owner: me
      })
    ])
    myModel1 = modelCreate[0]

    apollo = await testApolloServer({ authUserId: me.id })
  })

  if (FF_WORKSPACES_MODULE_ENABLED) {
    describe('creation', () => {
      describe('auth policy checks', () => {
        it('should support dedicated auth policy check', async () => {
          const res = await canCreateSavedView({
            projectId: myLackingProject.id
          })

          expect(res).to.not.haveGraphQLErrors()

          const data = res.data?.project.permissions.canCreateSavedView
          expect(data?.authorized).to.be.false
          expect(data?.code).to.equal(WorkspaceNoAccessError.code)
        })
      })
    })
  } else {
    it('should not allowing creating a group if workspaces are disabled', async () => {
      const resourceIds = model1ResourceIds()
      const resourceIdString = resourceIds.toString()

      const res = await createSavedViewGroup({
        input: {
          projectId: myProject.id,
          resourceIdString,
          groupName: 'Test Group'
        }
      })

      expect(res).to.haveGraphQLErrors({
        code: ForbiddenError.code
      })
      expect(res.data?.projectMutations.savedViewMutations.createGroup).to.not.be.ok
    })

    it('should not allowing creating a view if workspaces are disabled', async () => {
      const resourceIds = model1ResourceIds()
      const resourceIdString = resourceIds.toString()

      const res = await createSavedView({
        input: {
          projectId: myProject.id,
          resourceIdString,
          name: 'Test View',
          screenshot: fakeScreenshot,
          viewerState: fakeViewerState()
        }
      })

      expect(res).to.haveGraphQLErrors({
        code: ForbiddenError.code
      })
      expect(res.data?.projectMutations.savedViewMutations.createView).to.not.be.ok
    })
  }
})
