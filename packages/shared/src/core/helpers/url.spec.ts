import { describe, expect, it } from 'vitest'
import { parseQueryParameters } from './url.js'

describe('parseQueryParameters', () => {
  it('returns the parameters after the question mark', () => {
    expect(parseQueryParameters('/objects/1?a=1&b=two')).toEqual({ a: '1', b: 'two' })
  })

  it('collects a repeated parameter into an array, in the order given', () => {
    expect(parseQueryParameters('/x?id=1&other=3&id=2&id=4')).toEqual({
      id: ['1', '2', '4'],
      other: '3'
    })
  })

  it('decodes escaped characters and plus signs', () => {
    expect(parseQueryParameters('/x?name=a%20b&plus=c+d')).toEqual({
      name: 'a b',
      plus: 'c d'
    })
  })

  it('keeps a parameter without a value, and one without a name', () => {
    expect(parseQueryParameters('/x?flag&=1')).toEqual({ flag: '', '': '1' })
  })

  it('reads only up to a fragment', () => {
    expect(parseQueryParameters('/x?a=1#b=2')).toEqual({ a: '1' })
  })

  it('does not read a question mark inside the fragment as the start of a query', () => {
    expect(parseQueryParameters('/x#f?code=1')).toEqual({})
    expect(parseQueryParameters('/x?a=1#f?code=1')).toEqual({ a: '1' })
  })

  it('splits at the first question mark only', () => {
    expect(parseQueryParameters('/x?a=1?&b=2?3')).toEqual({ a: '1?', b: '2?3' })
    expect(parseQueryParameters('/x??a=1')).toEqual({ '?a': '1' })
  })

  it('returns nothing when there is no query', () => {
    expect(parseQueryParameters('/x')).toEqual({})
    expect(parseQueryParameters('/x?')).toEqual({})
    expect(parseQueryParameters('')).toEqual({})
  })

  it.each(['///?a=1', '//?a=1', 'http://[::1/x?a=1', '*?a=1'])(
    'reads the query of %s, which is not a valid url',
    (target) => {
      expect(parseQueryParameters(target)).toEqual({ a: '1' })
    }
  )

  it('leaves a malformed escape as it is', () => {
    expect(parseQueryParameters('/x?a=%ZZ')).toEqual({ a: '%ZZ' })
  })

  it('keeps a parameter called __proto__ like any other', () => {
    const parameters = parseQueryParameters('/x?__proto__=a&__proto__=b&constructor=c')

    expect(Object.keys(parameters)).toEqual(['__proto__', 'constructor'])
    expect(parameters['__proto__']).toEqual(['a', 'b'])
    expect(parameters['constructor']).toEqual('c')
    expect(Object.getPrototypeOf(parameters)).toBeNull()
    expect(JSON.stringify(parameters)).toEqual(
      '{"__proto__":["a","b"],"constructor":"c"}'
    )
  })

  it('reads the first 1000 parameters and no more, as url.parse() did', () => {
    const query = (count: number) =>
      Array.from({ length: count }, (_, i) => `k${i}=${i}`).join('&')

    expect(Object.keys(parseQueryParameters(`/x?${query(1000)}`))).toHaveLength(1000)

    const parameters = parseQueryParameters(`/x?${query(1001)}&k0=again`)
    expect(Object.keys(parameters)).toHaveLength(1000)
    expect(parameters['k999']).toEqual('999')
    expect(parameters['k1000']).toBeUndefined()
    expect(parameters['k0']).toEqual('0')
  })

  it('reads a long query in one pass', () => {
    // 200 000 parameters take a few milliseconds when each is read once, and far longer
    // when the whole query is searched again for every name
    const query = Array.from({ length: 200_000 }, (_, i) => `k${i % 1000}=${i}`).join(
      '&'
    )
    const started = performance.now()

    parseQueryParameters(`/x?${query}`)

    expect(performance.now() - started).toBeLessThan(2_000)
  })
})
