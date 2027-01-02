import { describe, expect, it, vi } from 'vitest'
import path from 'path'
import { packageRoot, resolve, srcRoot } from '@/bootstrap.js'

describe('The loader of the service', () => {
  it('knows its folders', () => {
    expect(packageRoot).toBe(path.resolve(__dirname, '..'))
    expect(srcRoot).toBe(path.join(packageRoot, 'src'))
  })

  it.each([
    ['@/main.js', path.join(srcRoot, 'main.js')],
    ['#/page.js', path.join(packageRoot, 'tests/page.js')]
  ])('finds %s', (name, file) => {
    const next = vi.fn()

    resolve(name, {}, next)

    expect(next).toHaveBeenCalledWith(expect.stringContaining(file), {})
  })
})
