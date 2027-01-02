import { RateLimitError } from '@/modules/core/errors/ratelimit'
import { statusCodePlugin } from '@/modules/core/graph/plugins/statusCode'
import {
  objectDataTransformFactory,
  SpeckleObjectsStream
} from '@/modules/core/rest/speckleObjectsStream'
import { BadRequestError, BaseError } from '@/modules/shared/errors'
import { mapAuthToServerError } from '@/modules/shared/helpers/errorHelper'
import type { GraphQLContext } from '@/modules/shared/helpers/typeHelper'
import { expectToThrow } from '@/test/assertionHelper'
import { ApolloServer, HeaderMap } from '@apollo/server'
import { Authz } from '@speckle/shared'
import { expect } from 'chai'
import { Readable } from 'stream'
import { text } from 'stream/consumers'

describe('Answers of the server @core', () => {
  describe('with objects', () => {
    const objects = [
      { id: 'a', dataText: '{"id":"a","x":1,"y":2}' },
      { id: 'b', dataText: '{"id":"b","y":2}' }
    ]

    it('are lines or a list', async () => {
      const send = (simple: boolean, items: object[] = objects) =>
        text(Readable.from(items).pipe(new SpeckleObjectsStream(simple)))

      expect(await send(true)).to.equal(
        'a\t{"id":"a","x":1,"y":2}\nb\t{"id":"b","y":2}\n'
      )
      expect(JSON.parse(await send(false))).to.deep.equal([
        { id: 'a', x: 1, y: 2 },
        { id: 'b', y: 2 }
      ])
      expect(await send(false, [])).to.equal('[]')
      expect(await send(true, [{ id: 'c', data: { z: 3 } }])).to.equal('c\t{"z":3}\n')
    })

    it('have the chosen parts', async () => {
      const send = (attributeMask?: { include: string[] } | { exclude: string[] }) =>
        text(
          Readable.from([objects[0]]).pipe(
            objectDataTransformFactory({ attributeMask })
          )
        )

      expect(await send()).to.equal('a\t{"id":"a","x":1,"y":2}\n')
      expect(await send({ include: ['x'] })).to.equal('a\t{"x":1}\n')
      expect(await send({ exclude: ['x'] })).to.equal('a\t{"id":"a","y":2}\n')
    })

    it('end with an error when an object is broken', async () => {
      const broken = Readable.from([{ id: 'a', dataText: '{' }]).pipe(
        objectDataTransformFactory({ attributeMask: { include: ['x'] } })
      )
      const error = await expectToThrow(() => text(broken))
      expect(error).to.be.instanceOf(SyntaxError)
    })
  })

  describe('with an error', () => {
    it('have a status of their own when there are too many requests', async () => {
      const server = new ApolloServer<GraphQLContext>({
        typeDefs: 'type Query { limited: String, wrong: String, code: String }',
        resolvers: {
          Query: {
            limited: () => {
              throw new RateLimitError({
                isWithinLimits: false,
                action: 'POST /graphql',
                msBeforeNext: 1
              })
            },
            wrong: () => {
              throw new BadRequestError('Wrong')
            }
          }
        },
        plugins: [statusCodePlugin]
      })
      const status = async (query: string) => {
        const res = await server.executeHTTPGraphQLRequest({
          httpGraphQLRequest: {
            method: 'POST',
            headers: new HeaderMap([['content-type', 'application/json']]),
            search: '',
            body: { query }
          },
          context: async () => ({} as GraphQLContext)
        })
        return res.status ?? 200
      }
      await server.start()
      expect(await status('{ limited wrong }')).to.equal(429)
      expect(await status('{ wrong }')).to.equal(200)
      await server.stop()
    })

    it('say what a rule for rights refused', () => {
      const rules = Object.values(Authz).filter(
        (item) => typeof item === 'function' && 'code' in item
      ) as unknown as (new (params: object) => Authz.AllAuthErrors)[]
      expect(rules).to.have.length.above(25)

      const statuses: Record<string, unknown> = {}
      for (const Rule of rules) {
        const rule = new Rule({
          message: 'The reason',
          payload: { workspaceSlug: 'office' }
        })
        let error: unknown
        try {
          error = mapAuthToServerError(rule)
        } catch (e) {
          error = e
        }
        expect(error, rule.code).to.be.instanceOf(BaseError)
        statuses[rule.code] = (error as BaseError).info().statusCode
      }
      expect(statuses).to.include({
        ProjectNotFound: 404,
        ProjectNoAccess: 403,
        ServerNoSession: 403,
        ProjectLastOwner: 400,
        VersionNotFound: 404
      })
    })
  })
})
