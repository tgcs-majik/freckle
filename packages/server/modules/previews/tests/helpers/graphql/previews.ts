import gql from 'graphql-tag'

export const onVersionPreviewGeneratedSubscription = gql`
  subscription OnVersionPreviewGenerated($projectId: String!) {
    projectVersionsPreviewGenerated(id: $projectId) {
      projectId
      versionId
      objectId
    }
  }
`
