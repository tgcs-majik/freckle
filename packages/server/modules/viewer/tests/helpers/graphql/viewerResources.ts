import { gql } from 'graphql-tag'

export const getViewerResourcesQuery = gql`
  query GetViewerResources(
    $projectId: String!
    $resourceIdString: String!
    $loadedVersionsOnly: Boolean!
  ) {
    project(id: $projectId) {
      viewerResources(
        resourceIdString: $resourceIdString
        loadedVersionsOnly: $loadedVersionsOnly
      ) {
        identifier
        items {
          modelId
          versionId
          objectId
        }
      }
    }
  }
`
