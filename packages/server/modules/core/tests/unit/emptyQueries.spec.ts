import * as accessRequests from '@/modules/accessrequests/repositories'
import * as auth from '@/modules/auth/repositories'
import * as apps from '@/modules/auth/repositories/apps'
import * as comments from '@/modules/comments/repositories/comments'
import * as branches from '@/modules/core/repositories/branches'
import * as commits from '@/modules/core/repositories/commits'
import * as streams from '@/modules/core/repositories/streams'
import * as userEmails from '@/modules/core/repositories/userEmails'
import * as users from '@/modules/core/repositories/users'
import * as emails from '@/modules/emails/repositories'
import * as pwdReset from '@/modules/pwdreset/repositories'
import * as invites from '@/modules/serverinvites/repositories/serverInvites'
import * as acl from '@/modules/shared/repositories/acl'
import { UserInputError } from '@/modules/core/errors/userinput'
import { InvalidArgumentError, LogicError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'
import type { Knex } from 'knex'

/** A database that must not be asked anything */
const unused = new Proxy(() => {}, {
  get: () => {
    throw new Error('The database was used')
  },
  apply: () => {
    throw new Error('The database was used')
  }
}) as unknown as Knex
const deps = { db: unused }

/** For what the types forbid, but callers without types can do */
const nothing = undefined as unknown as string

describe('Questions about nothing @core', () => {
  const answers: [name: string, ask: () => unknown, answer: unknown][] = [
    [
      'projects of versions',
      () => streams.getCommitStreamsFactory(deps)({ commitIds: [] }),
      []
    ],
    [
      'numbers of members',
      () => streams.getStreamsCollaboratorCountsFactory(deps)({ streamIds: [] }),
      {}
    ],
    [
      'members of projects',
      () => streams.getStreamsCollaboratorsFactory(deps)({ streamIds: [] }),
      {}
    ],
    [
      'numbers of projects',
      () => streams.getUserStreamCountsFactory(deps)({ userIds: [] }),
      {}
    ],
    [
      'source apps of projects',
      () => streams.getStreamsSourceAppsFactory(deps)([]),
      {}
    ],
    ['models', () => branches.getBranchesByIdsFactory(deps)([]), []],
    [
      'a model without a name',
      () => branches.getStreamBranchByNameFactory(deps)('id', ''),
      null
    ],
    [
      'a model without a project',
      () => branches.getStreamBranchByNameFactory(deps)('', 'main'),
      null
    ],
    ['numbers of models', () => branches.getStreamBranchCountsFactory(deps)([]), []],
    [
      'numbers of versions of models',
      () => branches.getBranchCommitCountsFactory(deps)([]),
      []
    ],
    [
      'moved versions',
      () => commits.moveCommitsToBranchFactory(deps)([], 'branch'),
      undefined
    ],
    ['numbers of versions', () => commits.getStreamCommitCountsFactory(deps)([]), []],
    ['models of versions', () => commits.getCommitBranchesFactory(deps)([]), []],
    [
      'versions of objects',
      () => commits.getObjectCommitsWithStreamIdsFactory(deps)([]),
      []
    ],
    [
      'versions in projects of users',
      () => commits.getUserStreamCommitCountsFactory(deps)({ userIds: [] }),
      {}
    ],
    [
      'versions by users',
      () => commits.getUserAuthoredCommitCountsFactory(deps)({ userIds: [] }),
      {}
    ],
    ['a user', () => users.getUserFactory(deps)(''), null],
    [
      'a user who is done with the introduction',
      () => users.markOnboardingCompleteFactory(deps)(''),
      false
    ],
    [
      'a main address',
      () => userEmails.findPrimaryEmailForUserFactory(deps)({} as { userId: string }),
      undefined
    ],
    ['an address', () => userEmails.findEmailFactory(deps)({}), undefined],
    [
      'addresses of a user',
      () => userEmails.findEmailsByUserIdFactory(deps)({ userId: '' }),
      []
    ],
    ['comments', () => comments.getCommentsFactory(deps)({ ids: [] }), []],
    [
      'when comments were read',
      () => comments.getCommentsViewedAtFactory(deps)([], 'user'),
      []
    ],
    [
      'when comments were read by nobody',
      () => comments.getCommentsViewedAtFactory(deps)(['id'], ''),
      []
    ],
    ['numbers of comments', () => comments.getStreamCommentCountsFactory(deps)([]), []],
    ['numbers of replies', () => comments.getCommentReplyCountsFactory(deps)([]), []],
    ['who replied', () => comments.getCommentReplyAuthorIdsFactory(deps)([]), {}],
    [
      'invitations of a user',
      () =>
        invites.queryAllUserResourceInvitesFactory(deps)({
          userId: '',
          resourceType: 'project'
        }),
      []
    ],
    [
      'an invitation to the server',
      () => invites.findServerInviteFactory(deps)(),
      null
    ],
    [
      'invitations to a project',
      () =>
        invites.queryAllResourceInvitesFactory(deps)({
          resourceId: '',
          resourceType: 'project'
        }),
      []
    ],
    [
      'deleted invitations to a project',
      () =>
        invites.deleteAllResourceInvitesFactory(deps)({
          resourceId: '',
          resourceType: 'project'
        }),
      false
    ],
    [
      'deleted invitations to the server',
      () => invites.deleteServerOnlyInvitesFactory(deps)(''),
      undefined
    ],
    [
      'changed invitations of nobody',
      () => invites.updateAllInviteTargetsFactory(deps)('', 'new'),
      undefined
    ],
    [
      'changed invitations of no addresses',
      () => invites.updateAllInviteTargetsFactory(deps)([], 'new'),
      undefined
    ],
    ['an invitation', () => invites.findInviteFactory(deps)({}), null],
    ['a deleted invitation', () => invites.deleteInviteFactory(deps)(''), false],
    [
      'deleted invitations of nobody',
      () => invites.deleteInvitesByTargetFactory(deps)('', 'project', 'id'),
      false
    ],
    [
      'deleted invitations of no addresses',
      () => invites.deleteInvitesByTargetFactory(deps)([], 'project', 'id'),
      false
    ],
    ['some invitations', () => invites.queryInvitesFactory(deps)([]), []],
    [
      'deleted invitations by a user',
      () => invites.deleteAllUserInvitesFactory(deps)(''),
      false
    ],
    [
      'an invitation without its token',
      () => invites.findInviteByTokenFactory(deps)({ token: '' }),
      null
    ],
    [
      'the role of nobody',
      () =>
        acl.getUserAclRoleFactory(deps)({
          aclTableName: 'server_acl',
          userId: '',
          resourceId: 'id'
        }),
      null
    ]
  ]
  for (const [name, ask, answer] of answers) {
    it(`need no query: ${name}`, async () => {
      expect(await ask()).to.deep.equal(answer)
    })
  }

  const refusals: [name: string, ask: () => unknown, error: new () => Error][] = [
    ['projects', () => streams.getStreamsFactory(deps)([]), InvalidArgumentError],
    [
      'a project',
      () => streams.getStreamFactory(deps)({ streamId: '' }),
      InvalidArgumentError
    ],
    [
      'the project of a version',
      () => streams.getCommitStreamFactory(deps)({ commitId: '' }),
      InvalidArgumentError
    ],
    [
      'favorites of nobody',
      () => streams.getFavoritedStreamsPageFactory(deps)({ userId: '' }),
      InvalidArgumentError
    ],
    [
      'a new favorite of nobody',
      () => streams.setStreamFavoritedFactory(deps)({ streamId: 'id', userId: '' }),
      InvalidArgumentError
    ],
    [
      'which projects are favorites',
      () =>
        streams.getBatchUserFavoriteDataFactory(deps)({ userId: 'id', streamIds: [] }),
      InvalidArgumentError
    ],
    [
      'whether nobody may have a favorite',
      () => streams.canUserFavoriteStreamFactory(deps)({ userId: '', streamId: 'id' }),
      InvalidArgumentError
    ],
    [
      'all projects of nobody',
      () => streams.getExplicitProjects(deps)({ filter: {}, limit: 1, cursor: null }),
      LogicError
    ],
    [
      'access requests to nothing',
      () =>
        accessRequests.getPendingAccessRequestsFactory(deps)(
          nothing as accessRequests.AccessRequestType,
          'id'
        ),
      InvalidArgumentError
    ],
    [
      'an access request',
      () => accessRequests.getPendingAccessRequestFactory(deps)(''),
      InvalidArgumentError
    ],
    [
      'a deleted access request',
      () => accessRequests.deleteRequestByIdFactory(deps)(''),
      InvalidArgumentError
    ],
    [
      'an access request of nobody',
      () =>
        accessRequests.getUsersPendingAccessRequestFactory(deps)(
          '',
          accessRequests.AccessRequestType.Stream,
          'id'
        ),
      InvalidArgumentError
    ],
    [
      'a new password',
      () => pwdReset.createTokenFactory(deps)(''),
      InvalidArgumentError
    ],
    [
      'a request for a new password',
      () => pwdReset.getPendingTokenFactory(deps)({}),
      InvalidArgumentError
    ],
    [
      'deleted tokens',
      () => auth.deleteExistingAuthTokensFactory(deps)(''),
      InvalidArgumentError
    ],
    [
      'a code without a challenge',
      () =>
        apps.createAuthorizationCodeFactory(deps)({
          appId: 'id',
          userId: 'id',
          challenge: ''
        }),
      UserInputError
    ],
    [
      'a check of an address',
      () => emails.getPendingTokenFactory(deps)({}),
      InvalidArgumentError
    ],
    [
      'deleted checks of an address',
      () => emails.deleteVerificationsFactory(deps)(''),
      InvalidArgumentError
    ],
    [
      'a new check of an address',
      () => emails.deleteOldAndInsertNewVerificationFactory(deps)(''),
      InvalidArgumentError
    ]
  ]
  for (const [name, ask, error] of refusals) {
    it(`are refused: ${name}`, async () => {
      expect(await expectToThrow(async () => await ask())).to.be.instanceOf(error)
    })
  }

  it('a model has a name', () => {
    expect(() => branches.validateBranchName('  ')).to.throw('Model name is required')
  })
})
