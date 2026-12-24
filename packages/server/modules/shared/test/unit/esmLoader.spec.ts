import { packageRoot } from '@/bootstrap'
import { expect } from 'chai'
import { spawnSync } from 'node:child_process'

/**
 * Evaluates code in a new Node process that preloads the loader the way the server
 * does. Anything Node warns about ends up in stderr.
 */
const run = (code: string) =>
  spawnSync(
    process.execPath,
    ['--import=./esmLoader.js', '--input-type=module', '--eval', code],
    {
      cwd: packageRoot,
      // TSX=true makes the '@/' alias point at the package root, where the fixtures are
      env: { ...process.env, TSX: 'true', NODE_OPTIONS: '' },
      encoding: 'utf8'
    }
  )

const print = (specifier: string) =>
  `const loaded = await import('${specifier}'); console.log(loaded.default.name ?? loaded.default)`

describe('esmLoader.js', () => {
  const cases = [
    {
      name: 'the @/ alias',
      specifier: '@/test/assets/esmLoader/plain.js',
      out: 'plain'
    },
    {
      name: 'the #/ alias',
      specifier: '#/test/assets/esmLoader/plain.js',
      out: 'plain'
    },
    {
      name: 'an import without an extension',
      specifier: '@/test/assets/esmLoader/plain',
      out: 'plain'
    },
    {
      name: 'a directory import',
      specifier: '@/test/assets/esmLoader/directory',
      out: 'directory index'
    },
    { name: 'a package', specifier: 'lodash-es/last.js', out: 'last' }
  ]

  cases.forEach(({ name, specifier, out }) => {
    it(`resolves ${name} without a deprecation warning`, () => {
      const result = run(print(specifier))

      expect(result.stderr).to.equal('')
      expect(result.stdout.trim()).to.equal(out)
      expect(result.status).to.equal(0)
    })
  })

  it('reports the original error for a module that does not exist', () => {
    const result = run(print('@/test/assets/esmLoader/missing'))

    expect(result.status).to.equal(1)
    expect(result.stderr).to.include('ERR_MODULE_NOT_FOUND')
    expect(result.stderr).to.include('test/assets/esmLoader/missing')
    expect(result.stderr).to.not.include('DeprecationWarning')
  })
})
