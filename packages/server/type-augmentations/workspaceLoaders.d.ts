import type DataLoader from 'dataloader'
import type { Workspace } from '@/modules/workspacesCore/domain/types'
import type { WorkspaceLimits } from '@speckle/shared'

/**
 * Request dataloaders that the dashboards, gatekeeperCore and workspacesCore modules
 * read when a workspaces module is loaded. No module in this repository provides
 * them, so they are optional and every reader has to handle their absence.
 */
declare module '@/modules/core/loaders' {
  interface ModularizedDataLoaders {
    workspaces?: {
      getWorkspace: DataLoader<string, Workspace | null>
      getWorkspaceBySlug: DataLoader<string, Workspace | null>
    }
    gatekeeper?: {
      getWorkspaceLimits: DataLoader<string, WorkspaceLimits | null>
    }
  }
}
