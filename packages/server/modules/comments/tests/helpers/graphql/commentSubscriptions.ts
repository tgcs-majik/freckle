import { gql } from 'graphql-tag'

export const onProjectCommentsUpdatedSubscription = gql`
  subscription OnProjectCommentsUpdated($target: ViewerUpdateTrackingTarget!) {
    projectCommentsUpdated(target: $target) {
      type
      id
      comment {
        id
      }
    }
  }
`

export const onViewerUserActivitySubscription = gql`
  subscription OnViewerUserActivity(
    $target: ViewerUpdateTrackingTarget!
    $sessionId: String
  ) {
    viewerUserActivityBroadcasted(target: $target, sessionId: $sessionId) {
      userName
      userId
      sessionId
      status
      user {
        id
      }
    }
  }
`

export const onCommentActivitySubscription = gql`
  subscription OnCommentActivity($projectId: String!, $resourceIds: [String]) {
    commentActivity(streamId: $projectId, resourceIds: $resourceIds) {
      type
      comment {
        id
      }
    }
  }
`

export const onCommentThreadActivitySubscription = gql`
  subscription OnCommentThreadActivity($projectId: String!, $commentId: String!) {
    commentThreadActivity(streamId: $projectId, commentId: $commentId) {
      type
      data
    }
  }
`

export const onUserViewerActivitySubscription = gql`
  subscription OnUserViewerActivity($projectId: String!, $resourceId: String!) {
    userViewerActivity(streamId: $projectId, resourceId: $resourceId)
  }
`

export const broadcastViewerUserActivityMutation = gql`
  mutation BroadcastViewerUserActivity(
    $projectId: String!
    $resourceIdString: String!
    $message: ViewerUserActivityMessageInput!
  ) {
    broadcastViewerUserActivity(
      projectId: $projectId
      resourceIdString: $resourceIdString
      message: $message
    )
  }
`

export const broadcastUserViewerActivityMutation = gql`
  mutation BroadcastUserViewerActivity(
    $projectId: String!
    $resourceId: String!
    $data: JSONObject
  ) {
    userViewerActivityBroadcast(
      streamId: $projectId
      resourceId: $resourceId
      data: $data
    )
  }
`

export const broadcastCommentThreadActivityMutation = gql`
  mutation BroadcastCommentThreadActivity(
    $projectId: String!
    $commentId: String!
    $data: JSONObject
  ) {
    userCommentThreadActivityBroadcast(
      streamId: $projectId
      commentId: $commentId
      data: $data
    )
  }
`
