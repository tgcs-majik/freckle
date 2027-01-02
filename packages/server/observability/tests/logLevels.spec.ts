import { logWithErr } from '@/observability/utils/logLevels'
import type { Logger } from '@/observability/logging'
import { BadRequestError, EnvironmentResourceError } from '@/modules/shared/errors'
import { ApolloError } from '@apollo/client/core'
import { expect } from 'chai'
import type { GraphQLErrorOptions } from 'graphql'
import { GraphQLError } from 'graphql'

describe('Level at which an error is logged @observability', () => {
  /** Logs the error, and tells at which level */
  const levelOf = (error: unknown) => {
    const logged: { level: string; err: Error; args: unknown[] }[] = []
    const logger = {
      child: ({ err }: { err: Error }) =>
        Object.fromEntries(
          ['info', 'warn', 'error'].map((level) => [
            level,
            (...args: unknown[]) => logged.push({ level, err, args })
          ])
        )
    } as unknown as Logger

    logWithErr(logger, error, { extra: 1 }, 'Broken {what}', 'thing')
    expect(logged).to.have.length(1)
    const [{ level, err, args }] = logged
    expect(err).to.be.instanceOf(Error)
    expect(args).to.deep.equal([{ extra: 1 }, 'Broken {what}', 'thing'])
    return level
  }
  const gql = (message: string, options?: GraphQLErrorOptions) =>
    new GraphQLError(message, options)
  const caused = (message: string, cause: Error) =>
    Object.assign(gql(message), { cause })

  const wrongType = 'Variable "$id" of non-null type "String!" must not be null.'
  const wrongField = 'Cannot query field "nam" on type "User". Did you mean "name"?'
  const nullAnswer = 'Cannot return null for non-nullable field User.name.'

  const cases: [level: string, what: string, error: unknown][] = [
    ['info', 'a wrong request', new BadRequestError('Wrong')],
    [
      'info',
      'a query that is not valid',
      gql('Wrong', { extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } })
    ],
    ['info', 'a connection that is closed', gql('Connection is closed.')],
    [
      'info',
      'a query with a wrong request below',
      caused('Broken', new BadRequestError())
    ],
    [
      'info',
      'a query that failed with a wrong request',
      gql('Broken', { originalError: new BadRequestError('Wrong') })
    ],
    ['info', 'an error of a client', new ApolloError({ errorMessage: 'Wrong' })],
    ['warn', 'a missing variable', gql(wrongType)],
    ['warn', 'a field that does not exist', gql(wrongField)],
    ['warn', 'an answer without a needed value', gql(nullAnswer)],
    ['warn', 'a query with such an error below', caused('Broken', gql(nullAnswer))],
    [
      'warn',
      'a query that failed with such an error',
      gql('Broken', { originalError: gql(nullAnswer) })
    ],
    ['error', 'a query that broke', gql('Broken')],
    ['error', 'a service that is gone', new EnvironmentResourceError('Gone')],
    ['error', 'any other error', new Error('Broken')],
    ['error', 'what is no error', 'text']
  ]
  cases.forEach(([level, what, error]) => {
    it(`is "${level}" for ${what}`, () => {
      expect(levelOf(error)).to.equal(level)
    })
  })
})
