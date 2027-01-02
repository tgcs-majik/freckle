import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getModuleDirectory } from './node.js'

it('returns the folder of the module that asks', () => {
  const folder = getModuleDirectory(import.meta)
  expect(existsSync(join(folder, 'node.spec.ts'))).toBe(true)
})

it('reads a folder name with a space', () => {
  const meta = { url: 'file:///my%20folder/module.js' } as ImportMeta
  expect(getModuleDirectory(meta)).toBe('/my folder')
})
