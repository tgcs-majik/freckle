import { expect, it } from 'vitest'
import { isUndefinedOrVoid } from './utilityTypes.js'

it('tells what a function without a result returns from null', () => {
  expect(isUndefinedOrVoid((() => {})())).toBe(true)
  expect(isUndefinedOrVoid(null)).toBe(false)
})
