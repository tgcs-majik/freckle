import type { CommandModule } from 'yargs'
import { cliLogger as logger } from '@/observability/logging'
import { buildDownloadProject } from '@/modules/cross-server-sync/helpers/download'
import { authorizeResolver } from '@/modules/shared'
import { Roles } from '@speckle/shared'

const command: CommandModule<
  unknown,
  {
    projectUrl: string
    authorId: string
    syncComments: boolean
    token?: string
    workspaceId?: string
  }
> = {
  command: 'project <projectUrl> <authorId> [syncComments]',
  describe: 'Download a project from an external Speckle server instance',
  builder: {
    projectUrl: {
      describe:
        'Public Project URL (e.g. https://latest.speckle.systems/projects/594d657cdd)',
      type: 'string'
    },
    authorId: {
      describe: 'ID of the local user that will own the project',
      type: 'string'
    },
    syncComments: {
      describe: 'Whether or not to sync comments as well',
      type: 'boolean',
      default: true
    },
    token: {
      describe: 'Target server auth token, in case the stream is private',
      type: 'string'
    },
    workspaceId: {
      describe: 'Target workspace id',
      type: 'string'
    }
  },
  handler: async (argv) => {
    if (argv.workspaceId) {
      await authorizeResolver(
        argv.authorId,
        argv.workspaceId,
        Roles.Workspace.Member,
        null
      )
    }

    await buildDownloadProject()(argv, { logger })
  }
}

export = command
