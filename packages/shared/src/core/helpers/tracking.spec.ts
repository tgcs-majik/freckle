import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { resolveMixpanelServerId, resolveMixpanelUserId } from './tracking.js'

const hash = (text: string) =>
  createHash('md5').update(text).digest('hex').toUpperCase()

it('makes an ID of an address that does not show it, whatever its case', () => {
  const id = resolveMixpanelUserId('Someone@Example.com')
  expect(id).toBe(`@${hash('someone@example.com')}`)
  expect(resolveMixpanelUserId('someone@example.com')).toBe(id)
})

it('makes an ID of a server name, whatever its case', () => {
  expect(resolveMixpanelServerId('Example.com')).toBe(hash('example.com'))
})
