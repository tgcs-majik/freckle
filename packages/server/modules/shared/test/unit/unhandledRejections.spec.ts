import { expect } from 'chai'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const mocha = createRequire(import.meta.url).resolve('mocha/bin/mocha.js')
const pathOf = (relative: string) => fileURLToPath(import.meta.resolve(relative))

describe('A promise that is rejected while nobody waits for it', () => {
  it('fails the test that it happens in', () => {
    const { status, stdout } = spawnSync(
      process.execPath,
      [
        '--import',
        import.meta.resolve('tsx'),
        mocha,
        '--no-config',
        '--require',
        pathOf('../../../../test/unhandledRejections.ts'),
        pathOf('./unhandledRejections.example.cjs')
      ],
      { encoding: 'utf8', timeout: 60_000 }
    )

    expect(stdout).to.include('Uncaught Error: nobody waits for this')
    expect(status).to.be.greaterThan(0)
  })
})
