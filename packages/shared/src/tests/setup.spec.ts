import { err, ok } from 'true-myth/result'
import { describe, expect, it } from 'vitest'
import { ProjectNoAccessError } from '../authz/domain/authErrors.js'

describe('toBeOKResult', () => {
  it.each([false, 0, '', null])('notices another value than %j', (value) => {
    expect(ok(value)).toBeOKResult({ value })
    expect(() => expect(ok('another')).toBeOKResult({ value })).toThrow(
      'to be an OK Result with value'
    )
  })

  it('takes any value if none is asked for', () => {
    expect(ok(false)).toBeOKResult()
    expect(ok(false)).toBeOKResult({})
  })
})

describe('toBeAuthErrorResult', () => {
  const result = err(new ProjectNoAccessError('You may not see this project'))

  it('notices another message', () => {
    expect(result).toBeAuthErrorResult({ message: 'may not see' })
    expect(() =>
      expect(result).toBeAuthErrorResult({ message: 'may not edit' })
    ).toThrow("with message substring 'may not edit'")
  })
})
