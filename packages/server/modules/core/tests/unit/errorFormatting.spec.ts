import { buildErrorFormatter } from '@/modules/core/graph/setup'
import { BadRequestError } from '@/modules/shared/errors'
import { expect } from 'chai'
import { GraphQLError } from 'graphql'
import { z } from 'zod'

describe('Errors of the GraphQL API @core', () => {
  const format = (originalError: Error) => {
    const error = new GraphQLError(originalError.message, { originalError })
    const formatError = buildErrorFormatter({ includeStacktraceInErrorResponses: true })
    return formatError!(
      { message: error.message, extensions: { stacktrace: ['{code} at line 1'] } },
      error
    )
  }

  it('fill in the values that the message names', () => {
    const info = { text: 'a', count: 2, list: [1], deep: { on: true } }
    const { message, extensions } = format(
      new BadRequestError('{text} {count} {list} {deep.on} {unknown}', { info })
    )
    expect(message).to.equal('a 2 [1] true {unknown}')
    expect(extensions).to.deep.equal({
      ...info,
      code: BadRequestError.code,
      statusCode: 400,
      stacktrace: [`${BadRequestError.code} at line 1`]
    })
  })

  it('tell which value is not valid', () => {
    const { error } = z.object({ name: z.string() }).safeParse({ name: 1 })
    const { message, extensions } = format(error!)
    expect(message).to.equal(
      'Validation error: Expected string, received number at "name"'
    )
    expect(extensions!.code).to.equal(BadRequestError.code)
  })
})
