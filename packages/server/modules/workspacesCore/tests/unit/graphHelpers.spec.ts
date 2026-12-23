import { UserInputError } from '@/modules/core/errors/userinput'
import type { GraphQLContext } from '@/modules/shared/helpers/typeHelper'
import { WorkspaceNotFoundError } from '@/modules/workspacesCore/errors'
import { parseWorkspaceIdentifier } from '@/modules/workspacesCore/helpers/graphHelpers'
import type { Workspace } from '@/modules/workspacesCore/domain/types'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

const workspace = { id: 'workspace-1', slug: 'my-workspace' } as Workspace

const buildContext = () =>
  ({
    loaders: {
      workspaces: {
        getWorkspace: {
          load: async (id: string) => (id === workspace.id ? workspace : null)
        },
        getWorkspaceBySlug: {
          load: async (slug: string) => (slug === workspace.slug ? workspace : null)
        }
      }
    }
  } as unknown as GraphQLContext)

describe('parseWorkspaceIdentifier', () => {
  it('finds a workspace by id', async () => {
    const result = await parseWorkspaceIdentifier({ id: workspace.id }, buildContext())
    expect(result).to.equal(workspace)
  })

  it('finds a workspace by slug', async () => {
    const result = await parseWorkspaceIdentifier(
      { slug: workspace.slug },
      buildContext()
    )
    expect(result).to.equal(workspace)
  })

  it('throws WorkspaceNotFoundError with a 404 for an unknown workspace', async () => {
    const e = await expectToThrow(() =>
      parseWorkspaceIdentifier({ id: 'unknown' }, buildContext())
    )
    expect(e).to.be.instanceOf(WorkspaceNotFoundError)
    expect(e.message).to.equal('Workspace not found')
    expect(WorkspaceNotFoundError.code).to.equal('WORKSPACE_NOT_FOUND_ERROR')
    expect(WorkspaceNotFoundError.statusCode).to.equal(404)
  })

  it('throws UserInputError when neither id nor slug is given', async () => {
    const e = await expectToThrow(() => parseWorkspaceIdentifier({}, buildContext()))
    expect(e).to.be.instanceOf(UserInputError)
  })
})
