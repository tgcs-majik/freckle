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
      // TSX=true makes the '@/' alias point at the package root, where the fixtures are.
      // The other two are emptied so that nothing inherited can silence a warning.
      env: { ...process.env, TSX: 'true', NODE_OPTIONS: '', NODE_NO_WARNINGS: '' },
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
    // The specifier that was asked for, not the last extension that was tried
    expect(result.stderr).to.match(/test\/assets\/esmLoader\/missing' imported from/)
    expect(result.stderr).to.not.include('missing.')
    expect(result.stderr).to.not.include('DeprecationWarning')
  })

  // Unlike the hooks of module.register(), these also see require()
  const requireFrom = (specifier: string) =>
    `import { createRequire } from 'node:module'
     const require = createRequire(process.cwd() + '/')
     try { console.log(require('${specifier}').name) } catch (e) { console.log(e.code) }`

  it('leaves require() of a package as it is', () => {
    const result = run(requireFrom('lodash/last.js'))

    expect(result.stderr).to.equal('')
    expect(result.stdout.trim()).to.equal('last')
  })

  it('reports the original error for a require() of a module that does not exist', () => {
    const result = run(requireFrom('./test/assets/esmLoader/missing'))

    expect(result.stderr).to.equal('')
    expect(result.stdout.trim()).to.equal('MODULE_NOT_FOUND')
  })
})
