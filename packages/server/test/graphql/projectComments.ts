import gql from 'graphql-tag'

export const basicProjectCommentFragment = gql`
  fragment BasicProjectComment on Comment {
    id
    rawText
    text {
      doc
    }
    authorId
  }
`

export const createProjectCommentMutation = gql`
  mutation CreateProjectComment($input: CreateCommentInput!) {
    commentMutations {
      create(input: $input) {
        ...BasicProjectComment
      }
    }
  }

  ${basicProjectCommentFragment}
`

export const createProjectCommentReplyMutation = gql`
  mutation CreateProjectCommentReply($input: CreateCommentReplyInput!) {
    commentMutations {
      reply(input: $input) {
        ...BasicProjectComment
      }
    }

    ${basicProjectCommentFragment}
  }
`

export const editProjectCommentMutation = gql`
  mutation EditProjectComment($input: EditCommentInput!) {
    commentMutations {
      edit(input: $input) {
        ...BasicProjectComment
      }
    }

    ${basicProjectCommentFragment}
  }
`

export const archiveProjectCommentMutation = gql`
  mutation ArchiveProjectComment($input: ArchiveCommentInput!) {
    commentMutations {
      archive(input: $input)
    }
  }
`

export const getProjectCommentQuery = gql`
  query GetProjectComment($projectId: String!, $commentId: String!) {
    project(id: $projectId) {
      comment(id: $commentId) {
        id
        rawText
        archived
        replies {
          totalCount
        }
      }
    }
  }
`
