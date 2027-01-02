import gql from 'graphql-tag'

export const getNotificationPreferencesQuery = gql`
  query GetNotificationPreferences($userId: String) {
    user(id: $userId) {
      notificationPreferences
    }
  }
`

export const updateNotificationPreferencesMutation = gql`
  mutation UpdateNotificationPreferences($preferences: JSONObject!) {
    userNotificationPreferencesUpdate(preferences: $preferences)
  }
`
