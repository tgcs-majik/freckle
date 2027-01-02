import { gql } from 'graphql-tag'

export const getProjectModelsTreeQuery = gql`
  query GetProjectModelsTree(
    $projectId: String!
    $limit: Int! = 25
    $cursor: String
    $filter: ProjectModelsTreeFilter
  ) {
    project(id: $projectId) {
      modelsTree(limit: $limit, cursor: $cursor, filter: $filter) {
        totalCount
        cursor
        items {
          id
          name
          fullName
          hasChildren
          model {
            id
            name
          }
          children {
            fullName
          }
        }
      }
    }
  }
`

export const getModelChildrenTreeQuery = gql`
  query GetModelChildrenTree($projectId: String!, $fullName: String!) {
    project(id: $projectId) {
      modelChildrenTree(fullName: $fullName) {
        name
        fullName
        hasChildren
      }
    }
  }
`
