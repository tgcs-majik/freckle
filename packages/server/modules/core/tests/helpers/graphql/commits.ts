import gql from 'graphql-tag'

export const updateCommitMutation = gql`
  mutation UpdateCommit($commit: CommitUpdateInput!) {
    commitUpdate(commit: $commit)
  }
`

export const deleteCommitMutation = gql`
  mutation DeleteCommit($commit: CommitDeleteInput!) {
    commitDelete(commit: $commit)
  }
`

export const receiveCommitMutation = gql`
  mutation ReceiveCommit($input: CommitReceivedInput!) {
    commitReceive(input: $input)
  }
`

export const getCommitContentQuery = gql`
  query GetCommitContent($streamId: String!, $commitId: String!) {
    stream(id: $streamId) {
      commit(id: $commitId) {
        id
        message
        branchName
      }
    }
  }
`
