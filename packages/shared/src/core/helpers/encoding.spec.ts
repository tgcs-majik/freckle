import { expect, it } from 'vitest'
import { safeParse } from './encoding.js'

const isList = (data: unknown): data is unknown[] => Array.isArray(data)

it('reads JSON', () => {
  expect(safeParse('{"a":1}')).toEqual({ a: 1 })
  expect(safeParse('[1]', isList)).toEqual([1])
})

it('returns null for what is not JSON, or not what was asked for', () => {
  expect(safeParse('{"a":')).toBeNull()
  expect(safeParse('{"a":1}', isList)).toBeNull()
})
