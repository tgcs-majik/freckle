import gql from 'graphql-tag'

export const requestVerificationOfEmailMutation = gql`
  mutation RequestVerificationOfEmail($id: ID!) {
    activeUserMutations {
      emailMutations {
        requestNewEmailVerification(input: { id: $id })
      }
    }
  }
`

export const requestVerificationByEmailMutation = gql`
  mutation RequestVerificationByEmail($email: String!) {
    requestVerificationByEmail(email: $email)
  }
`
