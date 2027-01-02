import { gql } from 'graphql-tag'

export const getProjectMembersQuery = gql`
  query GetProjectMembers($projectId: String!) {
    stream(id: $projectId) {
      collaborators {
        id
        role
        serverRole
      }
      pendingCollaborators {
        title
        role
        projectId
        projectName
        streamId
        streamName
        token
        user {
          id
        }
        invitedBy {
          id
        }
      }
    }
  }
`

export const getAdminStreamsQuery = gql`
  query GetAdminStreams(
    $offset: Int
    $query: String
    $orderBy: String
    $visibility: String
    $limit: Int
  ) {
    adminStreams(
      offset: $offset
      query: $query
      orderBy: $orderBy
      visibility: $visibility
      limit: $limit
    ) {
      totalCount
      items {
        id
        name
      }
    }
  }
`
