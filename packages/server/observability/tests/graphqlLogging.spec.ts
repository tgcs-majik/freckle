/* eslint-disable camelcase */
import { loggingPluginFactory } from '@/modules/core/graph/plugins/logging'
import { BadRequestError } from '@/modules/shared/errors'
import type { GraphQLContext } from '@/modules/shared/helpers/typeHelper'
import {
  logSubscriptionOperation,
  onOperationHandlerFactory
} from '@/observability/components/apollo/apolloSubscriptions'
import type { Logger } from '@/observability/logging'
import {
  enterNewRequestContext,
  getRequestContext
} from '@/observability/utils/requestContext'
import { ApolloServer } from '@apollo/server'
import { outsideOfRequests } from '@/test/helpers'
import { expect } from 'chai'
import { GraphQLError } from 'graphql'
import { Counter, Registry } from 'prom-client'
import type { ExecutionParams } from 'subscriptions-transport-ws'

type Logged = { level: string; msg?: string; [key: string]: unknown }

const makeLogger = (logged: Logged[], known: object = {}): Logger =>
  ({
    child: (more: object) => makeLogger(logged, { ...known, ...more }),
    ...Object.fromEntries(
      ['debug', 'info', 'warn', 'error'].map((level) => [
        level,
        (first: unknown, msg?: string) =>
          logged.push({
            level,
            ...known,
            ...(typeof first === 'string'
              ? { msg: first }
              : { ...(first as object), msg })
          })
      ])
    )
  } as unknown as Logger)

/** Runs something as part of a request that had two queries so far */
const inRequest = <T>(run: () => T) =>
  outsideOfRequests(() => {
    enterNewRequestContext({ reqId: 'request', logger: makeLogger([]) })
    Object.assign(getRequestContext()!.dbMetrics, { totalCount: 2, totalDuration: 3 })
    return run()
  })
const dbMetrics = { totalCount: 2, totalDuration: 3 }

describe('Log of GraphQL @observability', () => {
  let logged: Logged[]
  let context: GraphQLContext
  let cleared: number

  beforeEach(() => {
    logged = []
    cleared = 0
    context = {
      userId: 'ann',
      log: makeLogger(logged),
      clearCache: () => cleared++
    } as unknown as GraphQLContext
  })

  describe('for queries', () => {
    const register = new Registry()
    const server = new ApolloServer<GraphQLContext>({
      typeDefs: `type Query { good(email: String): String, wrong: String, broken: String }`,
      resolvers: {
        Query: {
          good: () => 'yes',
          wrong: () => {
            throw new BadRequestError('The request is wrong')
          },
          broken: () => {
            throw new Error('The server is broken')
          }
        }
      },
      plugins: [loggingPluginFactory({ registers: [register] })]
    })
    before(() => server.start())
    after(() => server.stop())

    const ask = (query: string, more: object = {}) =>
      server.executeOperation({ query, ...more }, { contextValue: context })

    it('tells what was asked, without addresses', async () => {
      const query = 'query Ask($email: String) { good(email: $email) }'
      await outsideOfRequests(() =>
        ask(query, { operationName: 'Ask', variables: { email: 'a@b.c' } })
      )

      expect(logged).to.have.length(1)
      const { apollo_query_duration_ms: duration, ...line } = logged[0]
      expect(duration).to.be.a('number')
      expect(line).to.deep.equal({
        level: 'info',
        msg: '{graphql_operation_title} finished after {apollo_query_duration_ms} ms',
        graphql_operation_kind: 'query',
        graphql_query: query,
        graphql_variables: { email: '[REDACTED]' },
        graphql_operation_name: 'Ask',
        graphql_operation_title: 'GQL Ask',
        actionName: 'Ask',
        userId: 'ann'
      })
      expect(await register.metrics()).to.match(/calls\{actionName="Ask"\} 1/)
    })

    it('names a query without a name after its field', async () => {
      await ask('{ good }')
      expect(logged[0].graphql_operation_name).to.equal('query good')
    })

    it('has less to tell about a query of fragments', async () => {
      const { body } = await ask('{ ...all } fragment all on Query { good }')

      expect(body).to.have.nested.property('singleResult.data.good', 'yes')
      expect(logged.map(({ level }) => level)).to.deep.equal(['debug', 'info'])
    })

    it('tells how much the database had to do', async () => {
      await inRequest(() => ask('{ good broken }'))
      expect(logged).to.have.length(2)
      for (const line of logged) expect(line).to.deep.include({ dbMetrics })
    })

    it('shows the worst of several errors', async () => {
      await ask('{ wrong broken }')

      expect(logged[0]).to.deep.include({
        level: 'error',
        error_count: 2,
        first_error: { message: 'The server is broken', path: 'broken' }
      })
    })

    it('does not call a wrong request an error', async () => {
      await ask('{ wrong }')
      await ask('{ nothing }')

      const failures = logged.filter((line) => 'error_count' in line)
      expect(failures.map(({ level }) => level)).to.deep.equal(['info', 'info'])
      expect(failures[0].first_error).to.deep.equal({
        message: 'The request is wrong',
        path: 'wrong'
      })
    })

    it('works without a logger of the request', async () => {
      context = { userId: null } as unknown as GraphQLContext
      const answers = [await ask('{ good }'), await ask('{ nothing }')]

      expect(answers.map(({ body }) => body)).to.have.nested.property(
        '[0].singleResult.data.good',
        'yes'
      )
      expect(answers[1].body).to.have.nested.property('singleResult.errors')
    })
  })

  describe('for subscriptions', () => {
    const register = new Registry()
    const counter = (name: string) =>
      new Counter({
        name,
        help: name,
        labelNames: ['subscriptionType', 'status'] as const,
        registers: [register]
      })
    const onOperation = onOperationHandlerFactory({
      metricSubscriptionTotalOperations: counter('operations'),
      metricSubscriptionTotalResponses: counter('responses')
    })
    const params = () =>
      ({
        query: 'subscription News { news }',
        operationName: 'News',
        variables: { email: 'a@b.c' },
        context
      } as unknown as ExecutionParams)
    const event = {
      graphql_operation_name: 'News',
      graphql_operation_type: 'subscription',
      graphql_query: 'subscription News { news }',
      graphql_variables: { email: '[REDACTED]' },
      userId: 'ann'
    }

    it('tells what was sent', async () => {
      const answer = { data: { news: 'yes' } }
      outsideOfRequests(() => {
        const operation = onOperation(() => {}, params())
        expect(operation.formatResponse!(answer as never)).to.equal(answer)
      })
      expect(cleared).to.equal(1)
      expect(logged).to.deep.equal([
        {
          ...event,
          level: 'debug',
          msg: 'Subscription event fired for {graphql_operation_name}'
        },
        {
          ...event,
          level: 'info',
          msg: 'GQL subscription event {graphql_operation_name} emitted'
        }
      ])
      const metrics = await register.metrics()
      expect(metrics).to.include('operations{subscriptionType="News"} 1')
      expect(metrics).to.include(
        'responses{subscriptionType="News",status="success"} 1'
      )
    })

    it('tells what went wrong', async () => {
      const operation = onOperation(() => {}, params())
      const error = new BadRequestError('Wrong', { info: { model: 'bridge' } })

      expect(operation.formatError!(error as never)).to.equal(error)
      operation.formatResponse!({
        errors: [new GraphQLError('One'), new GraphQLError('Two')]
      } as never)

      expect(cleared).to.equal(2)
      const failures = logged.filter(({ err }) => err)
      expect(failures.map(({ err }) => (err as Error).message)).to.deep.equal([
        'Wrong',
        'One',
        'Two'
      ])
      expect(failures[0]).to.include({ level: 'info', model: 'bridge' })
      expect(await register.metrics()).to.include(
        'responses{subscriptionType="News",status="error"} 1'
      )
    })

    it('counts the queries of each event on its own', () => {
      inRequest(() => {
        const operation = onOperation(() => {}, params())
        expect(getRequestContext()?.dbMetrics).to.deep.equal({
          totalCount: 0,
          totalDuration: 0
        })
        operation.formatResponse!({ data: {} } as never)
      })
      expect(logged).to.have.length(2)
      for (const line of logged)
        expect(line).to.deep.include({ req: { id: 'request' } })
    })

    it('has nothing to tell about nothing', () => {
      logSubscriptionOperation({ ctx: context, execParams: params() })
      logSubscriptionOperation({ ctx: context, execParams: params(), response: {} })
      expect(logged).to.be.empty
    })
  })
})
