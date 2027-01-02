import { gql } from 'graphql-tag'

const permissionFragment = gql`
  fragment Permission on PermissionCheckResult {
    authorized
    code
    errorMessage
  }
`

export const getProjectPermissionsQuery = gql`
  query GetProjectPermissions(
    $projectId: String!
    $modelId: String!
    $versionId: String!
  ) {
    project(id: $projectId) {
      permissions {
        canCreateModel {
          ...Permission
        }
        canMoveToWorkspace {
          ...Permission
        }
        canRead {
          ...Permission
        }
        canUpdate {
          ...Permission
        }
        canDelete {
          ...Permission
        }
        canUpdateAllowPublicComments {
          ...Permission
        }
        canReadSettings {
          ...Permission
        }
        canReadWebhooks {
          ...Permission
        }
        canLeave {
          ...Permission
        }
        canRequestRender {
          ...Permission
        }
        canPublish {
          ...Permission
        }
        canLoad {
          ...Permission
        }
        canInvite {
          ...Permission
        }
        canReadEmbedTokens {
          ...Permission
        }
        canCreateEmbedTokens {
          ...Permission
        }
        canRevokeEmbedTokens {
          ...Permission
        }
      }
      model(id: $modelId) {
        permissions {
          canUpdate {
            ...Permission
          }
          canDelete {
            ...Permission
          }
          canCreateVersion {
            ...Permission
          }
        }
      }
      version(id: $versionId) {
        permissions {
          canUpdate {
            ...Permission
          }
          canReceive {
            ...Permission
          }
        }
      }
    }
  }

  ${permissionFragment}
`

export const getUserPermissionsQuery = gql`
  query GetUserPermissions {
    activeUser {
      permissions {
        canCreatePersonalProject {
          ...Permission
        }
        canCreateWorkspace {
          ...Permission
        }
      }
    }
  }

  ${permissionFragment}
`
