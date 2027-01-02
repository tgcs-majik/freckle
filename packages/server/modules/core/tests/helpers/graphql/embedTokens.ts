import { gql } from 'graphql-tag'

export const getProjectEmbedTokensQuery = gql`
  query GetProjectEmbedTokens($projectId: String!, $limit: Int, $cursor: String) {
    project(id: $projectId) {
      embedTokens(limit: $limit, cursor: $cursor) {
        totalCount
        cursor
        items {
          tokenId
          projectId
          resourceIdString
          user {
            id
          }
        }
      }
    }
  }
`

export const revokeEmbedTokenMutation = gql`
  mutation RevokeEmbedToken($token: String!, $projectId: String!) {
    projectMutations {
      revokeEmbedToken(token: $token, projectId: $projectId)
    }
  }
`

export const revokeEmbedTokensMutation = gql`
  mutation RevokeEmbedTokens($projectId: String!) {
    projectMutations {
      revokeEmbedTokens(projectId: $projectId)
    }
  }
`
