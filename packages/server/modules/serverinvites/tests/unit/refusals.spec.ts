import type { GetStream } from '@/modules/core/domain/streams/operations'
import type { StreamWithOptionalRole } from '@/modules/core/domain/streams/types'
import type { User, UserWithOptionalRole } from '@/modules/core/domain/users/types'
import type { ServerInfo } from '@/modules/core/helpers/types'
import { StreamInvalidAccessError } from '@/modules/core/errors/stream'
import {
  ProjectInviteResourceType,
  ServerInviteResourceType
} from '@/modules/serverinvites/domain/constants'
import type {
  CreateInviteParams,
  FindInvite
} from '@/modules/serverinvites/domain/operations'
import type {
  ProjectInviteResourceTarget,
  ServerInviteRecord
} from '@/modules/serverinvites/domain/types'
import {
  InviteCreateValidationError,
  InviteFinalizingError,
  InviteNotFoundError
} from '@/modules/serverinvites/errors'
import { buildUserTarget } from '@/modules/serverinvites/helpers/core'
import { buildCoreInviteEmailContentsFactory } from '@/modules/serverinvites/services/coreEmailContents'
import {
  processFinalizedProjectInviteFactory,
  validateProjectInviteBeforeFinalizationFactory
} from '@/modules/serverinvites/services/coreFinalization'
import { collectAndValidateCoreTargetsFactory } from '@/modules/serverinvites/services/coreResourceCollection'
import {
  createAndSendInviteFactory,
  resendInviteEmailFactory
} from '@/modules/serverinvites/services/creation'
import { InviteFinalizationAction } from '@/modules/serverinvites/services/operations'
import {
  createProjectInviteFactory,
  getUserPendingProjectInviteFactory,
  getUserPendingProjectInvitesFactory
} from '@/modules/serverinvites/services/projectInviteManagement'
import { expectToThrow } from '@/test/assertionHelper'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

const never = async () => {
  throw new Error('This must not be used')
}

describe('What invitations refuse @serverinvites', () => {
  const inviter = { id: 'inviter', role: Roles.Server.User } as UserWithOptionalRole
  const serverInfo = {} as ServerInfo
  const noProject: GetStream = async () => undefined
  const project: GetStream = async () =>
    ({ id: 'project', name: 'House' } as StreamWithOptionalRole)
  const invite = (resource: Partial<ProjectInviteResourceTarget> | object = {}) =>
    ({
      id: 'invite',
      target: buildUserTarget('user'),
      inviterId: 'inviter',
      resource: {
        resourceType: ProjectInviteResourceType,
        resourceId: 'project',
        role: Roles.Stream.Reviewer,
        primary: true,
        ...resource
      }
    } as unknown as ServerInviteRecord)

  const expectError = async (
    run: () => unknown,
    type: new () => Error,
    message: string
  ) => {
    const error = await expectToThrow(async () => await run())
    expect(error).to.be.instanceOf(type)
    expect(error.message).to.include(message)
  }

  describe('when one is used', () => {
    const { ACCEPT, CANCEL, DECLINE } = InviteFinalizationAction
    const use = {
      finalizerUserId: 'user',
      finalizerResourceAccessLimits: null,
      action: ACCEPT as typeof ACCEPT
    }

    it('one that is not for a project', async () => {
      const validate = validateProjectInviteBeforeFinalizationFactory({
        getProject: never
      })
      await expectError(
        () =>
          validate({
            ...use,
            invite: invite({ resourceType: ServerInviteResourceType })
          }),
        InviteFinalizingError,
        'non-project invite'
      )
    })

    it('one for a project that is gone, unless it is declined', async () => {
      const validate = validateProjectInviteBeforeFinalizationFactory({
        getProject: noProject
      })
      const process = processFinalizedProjectInviteFactory({
        getProject: noProject,
        addProjectRole: never
      })
      for (const run of [
        () => validate({ ...use, invite: invite() }),
        () => validate({ ...use, invite: invite(), action: CANCEL }),
        () => process({ ...use, invite: invite() })
      ]) {
        await expectError(run, InviteFinalizingError, 'non-existant project')
      }

      await validate({ ...use, invite: invite(), action: DECLINE })
      await process({ ...use, invite: invite(), action: DECLINE })
    })

    it('one of somebody who may not invite any more', async () => {
      const accept = (error: Error) => () =>
        processFinalizedProjectInviteFactory({
          getProject: project,
          addProjectRole: async () => {
            throw error
          }
        })({ ...use, invite: invite() })

      await expectError(
        accept(new StreamInvalidAccessError()),
        InviteFinalizingError,
        'Original inviter no longer has the rights'
      )
      const broken = new Error('The database is gone')
      expect(await expectToThrow(accept(broken))).to.equal(broken)
    })

    it('nothing if no role is named, which makes a contributor', async () => {
      const roles: string[] = []
      await processFinalizedProjectInviteFactory({
        getProject: project,
        addProjectRole: async (_projectId, _userId, role) => {
          roles.push(role)
          return {} as StreamWithOptionalRole
        }
      })({ ...use, invite: invite({ role: undefined }) })
      expect(roles).to.deep.equal([Roles.Stream.Contributor])
    })
  })

  describe('when one is made', () => {
    const create = (resources: [], getUser = async () => inviter as User | null) =>
      createAndSendInviteFactory({
        getUser,
        findUserByTarget: async () => null,
        getServerInfo: async () => serverInfo,
        collectAndValidateResourceTargets: async () => resources,
        insertInviteAndDeleteOld: never,
        buildInviteEmailContents: never,
        emitEvent: never,
        finalizeInvite: never
      })(
        {
          inviterId: 'inviter',
          target: 'new@example.org'
        } as CreateInviteParams,
        null
      )

    it('one of nobody, or to nothing', async () => {
      await expectError(
        () => create([], async () => null),
        InviteCreateValidationError,
        'Invalid inviter'
      )
      await expectError(
        () => create([]),
        InviteCreateValidationError,
        'No primary resource could be resolved'
      )
    })

    it('a role on the server that does not exist', async () => {
      await expectError(
        () =>
          collectAndValidateCoreTargetsFactory({ getStream: never })({
            input: {
              inviterId: 'inviter',
              target: 'new@example.org',
              primaryResourceTarget: {
                resourceType: ServerInviteResourceType,
                resourceId: '',
                role: 'server:king' as typeof Roles.Server.User,
                primary: true
              }
            },
            inviter,
            inviterResourceAccessLimits: null,
            targetUser: null,
            target: { userId: null, userEmail: 'new@example.org' },
            serverInfo
          }),
        InviteCreateValidationError,
        'Invalid server role'
      )
    })

    it('one to a project of a workspace', async () => {
      await expectError(
        () =>
          createProjectInviteFactory({
            createAndSendInvite: never,
            getStream: async () =>
              ({ id: 'project', workspaceId: 'workspace' } as StreamWithOptionalRole)
          })({
            input: { projectId: 'project', email: 'new@example.org' },
            inviterId: 'inviter',
            inviterResourceAccessRules: null
          }),
        InviteCreateValidationError,
        'belongs to a workspace'
      )
    })
  })

  describe('when one is sent', () => {
    it('one of somebody who is gone', async () => {
      await expectError(
        () =>
          resendInviteEmailFactory({
            findInvite: (async () => invite()) as unknown as FindInvite,
            getUser: async () => null,
            findUserByTarget: async () => null,
            getServerInfo: async () => serverInfo,
            buildInviteEmailContents: never,
            markInviteUpdated: never
          })({ inviteId: 'invite' }),
        InviteCreateValidationError,
        'Invite inviter no longer exists'
      )
    })

    it('one to a project that is gone, or to something unknown', async () => {
      const write = (resource: object) => () =>
        buildCoreInviteEmailContentsFactory({ getStream: noProject })({
          invite: invite(resource),
          inviter,
          serverInfo
        })
      await expectError(write({}), InviteCreateValidationError, 'non-existant project')
      await expectError(
        write({ resourceType: 'garden' }),
        InviteCreateValidationError,
        'Unexpected resource target type: garden'
      )
    })
  })

  describe('when they are listed', () => {
    it('a user who does not exist', async () => {
      const list = getUserPendingProjectInvitesFactory({
        getUser: async () => null,
        getUserResourceInvites: never
      })
      await expectError(() => list('nobody'), InviteNotFoundError, 'Nonexistant user')
      expect(await list('')).to.deep.equal([])
    })

    it('to guess whose invitation is meant', async () => {
      const find = getUserPendingProjectInviteFactory({
        findInvite: never,
        getUser: never
      })
      expect(await find('project', null, null)).to.be.null
    })

    it('no invitation to an address, or one without a role', async () => {
      const found = await getUserPendingProjectInviteFactory({
        findInvite: (async () => ({
          ...invite({ role: undefined }),
          target: 'new@example.org'
        })) as unknown as FindInvite,
        getUser: never
      })('project', null, 'token')
      expect(found).to.deep.include({
        title: 'new@example.org',
        role: Roles.Stream.Contributor,
        user: null
      })
    })
  })
})
