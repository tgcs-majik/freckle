import { gql } from 'graphql-tag'

const commentThreadPageFragment = gql`
  fragment CommentThreadPage on CommentCollection {
    totalCount
    cursor
    items {
      id
    }
  }
`

export const getProjectCommentThreadsQuery = gql`
  query GetProjectCommentThreads(
    $projectId: String!
    $limit: Int
    $cursor: String
    $filter: ProjectCommentsFilter
  ) {
    project(id: $projectId) {
      commentThreads(limit: $limit, cursor: $cursor, filter: $filter) {
        totalCount
        totalArchivedCount
        cursor
        items {
          id
          viewedAt
          resources {
            resourceId
            resourceType
          }
        }
      }
    }
  }
`

export const getModelCommentThreadsQuery = gql`
  query GetModelCommentThreads(
    $projectId: String!
    $modelId: String!
    $limit: Int! = 25
    $cursor: String
  ) {
    project(id: $projectId) {
      model(id: $modelId) {
        commentThreads(limit: $limit, cursor: $cursor) {
          ...CommentThreadPage
        }
      }
    }
  }

  ${commentThreadPageFragment}
`

export const getVersionCommentThreadsQuery = gql`
  query GetVersionCommentThreads(
    $projectId: String!
    $versionId: String!
    $limit: Int! = 25
    $cursor: String
  ) {
    project(id: $projectId) {
      version(id: $versionId) {
        commentThreads(limit: $limit, cursor: $cursor) {
          ...CommentThreadPage
        }
      }
    }
  }

  ${commentThreadPageFragment}
`

export const getCommentThreadQuery = gql`
  query GetCommentThread($projectId: String!, $threadId: String!) {
    project(id: $projectId) {
      permissions {
        canCreateComment {
          authorized
        }
        canBroadcastActivity {
          authorized
        }
      }
      comment(id: $threadId) {
        id
        hasParent
        viewedAt
        author {
          id
        }
        parent {
          id
        }
        replies {
          totalCount
          items {
            id
            hasParent
            parent {
              id
            }
          }
        }
        replyCount: replies(limit: 0) {
          totalCount
        }
        replyAuthors(limit: 1) {
          totalCount
          items {
            id
          }
        }
        resources {
          resourceId
          resourceType
        }
        viewerResources {
          modelId
          versionId
          objectId
        }
        permissions {
          canArchive {
            authorized
          }
        }
      }
    }
  }
`

export const getCommentCountsQuery = gql`
  query GetCommentCounts($projectId: String!, $versionId: String!) {
    stream(id: $projectId) {
      commentCount
      commit(id: $versionId) {
        commentCount
      }
    }
  }
`

export const markProjectCommentViewedMutation = gql`
  mutation MarkProjectCommentViewed($input: MarkCommentViewedInput!) {
    commentMutations {
      markViewed(input: $input)
    }
  }
`

export const getCommentViewerStateQuery = gql`
  query GetCommentViewerState($projectId: String!, $commentId: String!) {
    project(id: $projectId) {
      comment(id: $commentId) {
        data
        viewerState
      }
    }
  }
`
