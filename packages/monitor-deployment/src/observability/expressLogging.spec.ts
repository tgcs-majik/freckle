import { getRequestParameters } from '@/observability/expressLogging.js'
import type { IncomingMessage } from 'http'
import { describe, expect, it } from 'vitest'

const request = (url: string, originalUrl?: string) =>
  ({ url, originalUrl } as unknown as IncomingMessage)

describe('getRequestParameters', () => {
  it('returns the query parameters of the request url', () => {
    expect(getRequestParameters(request('/metrics?a=1&b=two'))).toEqual({
      a: '1',
      b: 'two'
    })
  })

  it('prefers the original url of a mounted express request', () => {
    expect(getRequestParameters(request('/?a=1', '/api/x?b=2'))).toEqual({ b: '2' })
  })

  it('collects a repeated parameter into an array', () => {
    expect(getRequestParameters(request('/x?id=1&id=2&other=3'))).toEqual({
      id: ['1', '2'],
      other: '3'
    })
  })

  it('returns nothing for a url without a query, or without a url', () => {
    expect(getRequestParameters(request('/x'))).toEqual({})
    expect(getRequestParameters(request(''))).toEqual({})
  })

  it('reads the query of a request target that is not a valid url', () => {
    expect(getRequestParameters(request('///?a=1'))).toEqual({ a: '1' })
  })
})
