import { gql } from 'graphql-tag'

export const getProjectModelsQuery = gql`
  query GetProjectModels(
    $projectId: String!
    $limit: Int! = 25
    $cursor: String
    $filter: ProjectModelsFilter
  ) {
    project(id: $projectId) {
      models(limit: $limit, cursor: $cursor, filter: $filter) {
        totalCount
        cursor
        items {
          id
          name
        }
      }
    }
  }
`

export const getProjectModelQuery = gql`
  query GetProjectModel($projectId: String!, $modelId: String!) {
    project(id: $projectId) {
      model(id: $modelId) {
        id
        name
        displayName
        projectId
        previewUrl
        author {
          id
        }
        childrenTree {
          fullName
        }
      }
    }
  }
`

export const getPaginatedProjectVersionsQuery = gql`
  query GetPaginatedProjectVersions(
    $projectId: String!
    $limit: Int! = 25
    $cursor: String
  ) {
    project(id: $projectId) {
      versions(limit: $limit, cursor: $cursor) {
        totalCount
        cursor
        items {
          id
          message
          model {
            name
          }
        }
      }
    }
  }
`

export const getModelVersionsQuery = gql`
  query GetModelVersions(
    $projectId: String!
    $modelId: String!
    $limit: Int! = 25
    $cursor: String
    $filter: ModelVersionsFilter
  ) {
    project(id: $projectId) {
      model(id: $modelId) {
        versions(limit: $limit, cursor: $cursor, filter: $filter) {
          totalCount
          cursor
          items {
            id
          }
        }
      }
    }
  }
`

export const getModelVersionQuery = gql`
  query GetModelVersion($projectId: String!, $modelId: String!, $versionId: String!) {
    project(id: $projectId) {
      model(id: $modelId) {
        version(id: $versionId) {
          id
          message
          previewUrl
          authorUser {
            id
          }
          model {
            id
          }
        }
      }
    }
  }
`

export const getActiveUserVersionCountQuery = gql`
  query GetActiveUserVersionCount($authoredOnly: Boolean!) {
    activeUser {
      versions(authoredOnly: $authoredOnly) {
        totalCount
      }
    }
  }
`

export const updateProjectModelMutation = gql`
  mutation UpdateProjectModel($input: UpdateModelInput!) {
    modelMutations {
      update(input: $input) {
        id
        name
        description
      }
    }
  }
`

export const deleteProjectModelMutation = gql`
  mutation DeleteProjectModel($input: DeleteModelInput!) {
    modelMutations {
      delete(input: $input)
    }
  }
`

export const updateProjectVersionMutation = gql`
  mutation UpdateProjectVersion($input: UpdateVersionInput!) {
    versionMutations {
      update(input: $input) {
        id
        message
      }
    }
  }
`

export const moveProjectVersionsMutation = gql`
  mutation MoveProjectVersions($input: MoveVersionsInput!) {
    versionMutations {
      moveToModel(input: $input) {
        id
        name
      }
    }
  }
`

export const deleteProjectVersionsMutation = gql`
  mutation DeleteProjectVersions($input: DeleteVersionsInput!) {
    versionMutations {
      delete(input: $input)
    }
  }
`
