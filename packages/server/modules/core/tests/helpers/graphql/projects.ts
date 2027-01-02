import { gql } from 'graphql-tag'

export const getUserProjectListQuery = gql`
  query GetUserProjectList(
    $limit: Int! = 25
    $cursor: String
    $filter: UserProjectsFilter
    $sortBy: [String!]
  ) {
    activeUser {
      projects(limit: $limit, cursor: $cursor, filter: $filter, sortBy: $sortBy) {
        totalCount
        numberOfHidden
        cursor
        items {
          id
        }
      }
    }
  }
`

export const getProjectTeamQuery = gql`
  query GetProjectTeam($projectId: String!) {
    project(id: $projectId) {
      role
      sourceApps
      team {
        id
        role
        user {
          name
        }
      }
    }
  }
`

export const deleteProjectMutation = gql`
  mutation DeleteProject($id: String!) {
    projectMutations {
      delete(id: $id)
    }
  }
`

export const leaveProjectMutation = gql`
  mutation LeaveProject($id: String!) {
    projectMutations {
      leave(id: $id)
    }
  }
`

export const createOnboardingProjectMutation = gql`
  mutation CreateOnboardingProject {
    projectMutations {
      createForOnboarding {
        id
        name
        visibility
        role
      }
    }
  }
`

export const getProjectContentQuery = gql`
  query GetProjectContent($projectId: String!) {
    project(id: $projectId) {
      name
      description
      models {
        items {
          id
          name
          author {
            id
          }
          versions {
            items {
              id
              message
              referencedObject
              authorUser {
                id
              }
            }
          }
        }
      }
      commentThreads {
        items {
          id
          rawText
          viewerResources {
            modelId
            versionId
            objectId
          }
          replies {
            items {
              id
              rawText
            }
          }
        }
      }
    }
  }
`
