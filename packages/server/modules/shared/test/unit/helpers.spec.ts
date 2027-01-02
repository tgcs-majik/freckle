import { db } from '@/db/knex'
import { Users } from '@/modules/core/dbSchema'
import { validateScope } from '@/modules/shared/authz'
import { EnvironmentResourceError } from '@/modules/shared/errors'
import {
  compositeCursorTools,
  decodeIsoDateCursor,
  encodeCursor,
  encodeIsoDateCursor,
  numberOfFreeConnections
} from '@/modules/shared/helpers/dbHelper'
import { getCause, mapAuthToServerError } from '@/modules/shared/helpers/errorHelper'
import { sanitizeImageUrl } from '@/modules/shared/helpers/sanitization'
import { getIpFromRequest } from '@/modules/shared/utils/ip'
import { Authz } from '@speckle/shared'
import { expect } from 'chai'
import type { IncomingMessage } from 'http'
import type { Knex } from 'knex'
import VError from 'verror'

describe('Shared helpers @shared', () => {
  describe('for the address of an image', () => {
    const data = 'data:image/png;base64,aGVsbG8='
    const cases: [string, string | null | undefined, string | null][] = [
      [
        'keep an image on the web',
        'https://a.test/b.PNG?c=d',
        'https://a.test/b.PNG?c=d'
      ],
      ['keep an image in the text', data, data],
      ['drop what is missing', undefined, null],
      ['drop what is empty', '', null],
      ['drop what is no address', 'b.png', null],
      ['drop a script', 'javascript:alert(1)//.png', null],
      ['drop what is no image', 'https://a.test/b.html', null],
      ['drop a page without a name', 'https://a.test/', null],
      ['drop a name that ends with a dot', 'https://a.test/b.', null],
      ['drop broken data', `${data}"><script>`, null]
    ]
    for (const [what, image, expected] of cases) {
      it(what, () => {
        expect(sanitizeImageUrl(image)).to.equal(expected)
      })
    }
  })

  describe('for cursors', () => {
    it('read a date, and nothing else', () => {
      const date = new Date()
      expect(decodeIsoDateCursor(encodeIsoDateCursor(date))).to.equal(
        date.toISOString()
      )
      expect(decodeIsoDateCursor('')).to.equal(null)
      expect(decodeIsoDateCursor(encodeCursor('tomorrow'))).to.equal(null)
    })

    it('have none after the last page', () => {
      const { resolveNewCursor } = compositeCursorTools({
        schema: Users,
        cols: ['createdAt', 'id']
      })
      expect(resolveNewCursor([])).to.equal(null)
    })

    it('filter in the order of the page, also when they are decoded already', () => {
      const { applyCursorSortAndFilter } = compositeCursorTools({
        schema: Users,
        cols: ['createdAt', 'id']
      })
      const { sql, bindings } = applyCursorSortAndFilter({
        query: db('users'),
        cursor: { createdAt: '2027-01-01', id: 'ann' },
        sort: 'asc'
      }).toSQL()

      expect(sql).to.include('("users"."createdAt", "users"."id") > (?, ?)')
      expect(sql).to.include('order by "users"."createdAt" asc, "users"."id" asc')
      expect(bindings).to.deep.equal(['2027-01-01', 'ann'])
    })

    it('read only what has all the columns', () => {
      const { decode, resolveNewCursor } = compositeCursorTools({
        schema: Users,
        cols: ['createdAt', 'id']
      })
      const createdAt = new Date()
      const last = { createdAt, id: 'b', name: 'not in the cursor' }
      expect(decode(resolveNewCursor([{ createdAt, id: 'a' }, last]))).to.deep.equal({
        createdAt: createdAt.toISOString(),
        id: 'b'
      })
      expect(resolveNewCursor([])).to.equal(null)
      for (const garbage of ['{', 'null', '"text"', '{"id":"a"}']) {
        expect(decode(encodeCursor(garbage))).to.equal(null)
      }
      expect(decode(null)).to.equal(null)
    })
  })

  describe('for connections to the database', () => {
    it('count the free ones', () => {
      expect(numberOfFreeConnections(db)).to.be.greaterThan(0)
    })

    it('need a database', () => {
      for (const none of [undefined, {}, { client: {} }]) {
        expect(() => numberOfFreeConnections(none as unknown as Knex)).to.throw(
          EnvironmentResourceError
        )
      }
    })
  })

  describe('for errors', () => {
    it('find the cause', () => {
      const cause = new Error('cause')
      expect(getCause(new VError(cause, 'error'))).to.equal(cause)
      expect(getCause(new Error('error', { cause }))).to.equal(cause)
      expect(getCause(new Error('error'))).to.equal(null)
    })

    for (const [what, error, statusCode] of [
      ['a module that is off', new Authz.AutomateNotEnabledError(), 403],
      ['a limit', new Authz.PersonalProjectsLimitedError(), 400],
      ['who is not signed in', new Authz.ServerNoSessionError(), 403],
      ['a project that is gone', new Authz.ProjectNotFoundError(), 404]
    ] as const) {
      it(`know the answer for ${what}`, () => {
        expect(mapAuthToServerError(error).info()).to.deep.include({ statusCode })
      })
    }

    it('stop at an error that nobody thought of', () => {
      const unknown = { code: 'new' } as unknown as Authz.AllAuthErrors
      expect(() => mapAuthToServerError(unknown)).to.throw()
    })
  })

  it('do not name a scope that has no name', async () => {
    const { authResult } = await validateScope({ requiredScope: '' })({
      context: { auth: true },
      authResult: { authorized: true }
    })
    expect(authResult)
      .to.have.nested.property('error.message')
      .that.matches(/required scope\.$/)
  })

  it('find the address of a client without a proxy', () => {
    const message = (remoteAddress?: string) =>
      ({ headers: {}, connection: { remoteAddress } } as unknown as IncomingMessage)
    expect(getIpFromRequest(message('203.0.113.7'))).to.equal('203.0.113.7')
    expect(getIpFromRequest(message())).to.equal(null)
    expect(getIpFromRequest({} as IncomingMessage)).to.equal(null)
  })
})
