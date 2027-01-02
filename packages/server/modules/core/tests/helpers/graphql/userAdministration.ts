import { gql } from 'graphql-tag'

export const changeUserRoleMutation = gql`
  mutation ChangeUserRole($input: UserRoleInput!) {
    userRoleChange(userRoleInput: $input)
  }
`

export const deleteOwnUserMutation = gql`
  mutation DeleteOwnUser($email: String!) {
    userDelete(userConfirmation: { email: $email })
  }
`

export const deleteUserAsAdminMutation = gql`
  mutation DeleteUserAsAdmin($email: String!) {
    adminDeleteUser(userConfirmation: { email: $email })
  }
`

export const updateEmailVerificationMutation = gql`
  mutation UpdateEmailVerification($input: AdminUpdateEmailVerificationInput!) {
    admin {
      updateEmailVerification(input: $input)
    }
  }
`

export const getUserByIdQuery = gql`
  query GetUserById($id: String) {
    user(id: $id) {
      id
      email
      role
      verified
    }
  }
`

export const getAdminUserListQuery = gql`
  query GetAdminUserList(
    $limit: Int! = 25
    $cursor: String
    $query: String
    $role: ServerRole
  ) {
    admin {
      userList(limit: $limit, cursor: $cursor, query: $query, role: $role) {
        totalCount
        cursor
        items {
          id
        }
      }
    }
  }
`

export const getAdminInviteListQuery = gql`
  query GetAdminInviteList($limit: Int! = 25, $cursor: String, $query: String) {
    admin {
      inviteList(limit: $limit, cursor: $cursor, query: $query) {
        totalCount
        cursor
        items {
          email
          invitedBy {
            id
          }
        }
      }
    }
  }
`

export const getServerStatisticsQuery = gql`
  query GetServerStatistics {
    admin {
      serverStatistics {
        totalProjectCount
        totalUserCount
        totalPendingInvites
      }
    }
  }
`

export const searchLimitedUsersQuery = gql`
  query SearchLimitedUsers(
    $query: String!
    $limit: Int! = 25
    $cursor: String
    $archived: Boolean
    $emailOnly: Boolean
  ) {
    userSearch(
      query: $query
      limit: $limit
      cursor: $cursor
      archived: $archived
      emailOnly: $emailOnly
    ) {
      cursor
      items {
        id
        role
      }
    }
  }
`

export const getUsersByEmailQuery = gql`
  query GetUsersByEmail($input: BulkUsersRetrievalInput!) {
    usersByEmail(input: $input) {
      id
    }
  }
`

export const getPasswordStrengthQuery = gql`
  query GetPasswordStrength($password: String!) {
    userPwdStrength(pwd: $password) {
      score
      feedback {
        warning
        suggestions
      }
    }
  }
`

export const getOnboardingStateQuery = gql`
  query GetOnboardingState {
    activeUser {
      isOnboardingFinished
    }
  }
`

export const finishOnboardingMutation = gql`
  mutation FinishOnboarding($input: OnboardingCompletionInput) {
    activeUserMutations {
      finishOnboarding(input: $input)
    }
  }
`

export const getServerRolesAndScopesQuery = gql`
  query GetServerRolesAndScopes {
    serverInfo {
      automateUrl
      enableNewWebUiMessaging
      roles {
        name
      }
      scopes {
        name
      }
      serverRoles {
        id
        title
      }
    }
  }
`
