import { gql } from 'graphql-tag'

export const getProjectWebhookQuery = gql`
  query GetProjectWebhook($projectId: String!, $webhookId: String!) {
    project(id: $projectId) {
      webhooks(id: $webhookId) {
        totalCount
        items {
          id
        }
      }
    }
  }
`

export const getProjectFileUploadQuery = gql`
  query GetProjectFileUpload($projectId: String!, $fileId: String!) {
    stream(id: $projectId) {
      fileUpload(id: $fileId) {
        id
      }
    }
  }
`
