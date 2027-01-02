import { gql } from 'graphql-tag'

export const batchCreateProjectInvitesMutation = gql`
  mutation BatchCreateProjectInvites(
    $projectId: ID!
    $input: [ProjectInviteCreateInput!]!
  ) {
    projectMutations {
      invites {
        batchCreate(projectId: $projectId, input: $input) {
          id
        }
      }
    }
  }
`

export const useProjectInviteMutation = gql`
  mutation UseProjectInvite($input: ProjectInviteUseInput!) {
    projectMutations {
      invites {
        use(input: $input)
      }
    }
  }
`

export const cancelProjectInviteMutation = gql`
  mutation CancelProjectInvite($projectId: ID!, $inviteId: String!) {
    projectMutations {
      invites {
        cancel(projectId: $projectId, inviteId: $inviteId) {
          id
        }
      }
    }
  }
`

export const getProjectInvitedTeamQuery = gql`
  query GetProjectInvitedTeam($projectId: String!) {
    project(id: $projectId) {
      invitedTeam {
        inviteId
        title
        role
        user {
          id
        }
      }
    }
  }
`

export const getProjectInviteQuery = gql`
  query GetProjectInvite($projectId: String!, $token: String) {
    projectInvite(projectId: $projectId, token: $token) {
      inviteId
      title
      role
      invitedBy {
        id
      }
      user {
        id
      }
    }
  }
`

export const getServerInviteByTokenQuery = gql`
  query GetServerInviteByToken($token: String) {
    serverInviteByToken(token: $token) {
      id
      email
      invitedBy {
        id
      }
    }
  }
`
