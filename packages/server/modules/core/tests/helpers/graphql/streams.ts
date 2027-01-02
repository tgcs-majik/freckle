import { gql } from 'graphql-tag'

export const getStreamCommitsQuery = gql`
  query GetStreamCommits($streamId: String!, $limit: Int! = 25, $cursor: String) {
    stream(id: $streamId) {
      commits(limit: $limit, cursor: $cursor) {
        totalCount
        cursor
        items {
          id
        }
      }
    }
  }
`

export const getStreamCommitQuery = gql`
  query GetStreamCommit($streamId: String!, $commitId: String) {
    stream(id: $streamId) {
      commit(id: $commitId) {
        id
        authorId
        authorName
        authorAvatar
        branchName
        branch {
          id
          name
        }
        stream {
          id
        }
      }
    }
  }
`

export const getStreamBranchQuery = gql`
  query GetStreamBranch($streamId: String!, $name: String!, $limit: Int! = 25) {
    stream(id: $streamId) {
      branch(name: $name) {
        id
        name
        author {
          id
        }
        commits(limit: $limit) {
          totalCount
          items {
            id
          }
        }
      }
    }
  }
`

export const getOwnStreamsQuery = gql`
  query GetOwnStreams($query: String, $limit: Int, $cursor: String) {
    streams(query: $query, limit: $limit, cursor: $cursor) {
      totalCount
      cursor
      items {
        id
      }
    }
  }
`

export const getModelByNameQuery = gql`
  query GetModelByName($projectId: String!, $name: String!) {
    project(id: $projectId) {
      modelByName(name: $name) {
        id
      }
    }
  }
`

export const createNamedModelMutation = gql`
  mutation CreateNamedModel($input: CreateModelInput!) {
    modelMutations {
      create(input: $input) {
        id
        name
        description
      }
    }
  }
`

export const onStreamDeletedSubscription = gql`
  subscription OnStreamDeleted($streamId: String!) {
    streamDeleted(streamId: $streamId)
  }
`

export const onPreviewGeneratedSubscription = gql`
  subscription OnPreviewGenerated($projectId: String!) {
    projectVersionsPreviewGenerated(id: $projectId) {
      projectId
      versionId
      objectId
    }
  }
`
