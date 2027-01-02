import gql from 'graphql-tag'

export const setUserFlagMutation = gql`
  mutation SetUserFlag($key: String!, $value: Boolean!) {
    activeUserMutations {
      meta {
        setFlag(key: $key, value: $value)
      }
    }
  }
`

export const getUserFlagQuery = gql`
  query GetUserFlag($key: String!) {
    activeUser {
      meta {
        flag(key: $key)
      }
    }
  }
`
