// utils/diff-coverage.mjs fails a pull request that changes code which no test runs. Each test
// here gives it a small repository with one change and the coverage report of that change.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { after, test } from 'node:test'

const script = join(import.meta.dirname, '../../utils/diff-coverage.mjs')
const folders = []
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true })))

/**
 * Runs the script on a repository that has `before`, then `changed`, and the given report. A
 * file with the content null is removed.
 */
const check = ({ before = {}, changed, report = '', base = 'HEAD~1' }) => {
  const cwd = mkdtempSync(join(tmpdir(), 'diff-coverage-'))
  folders.push(cwd)
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args],
      {
        cwd
      }
    )
  const write = (files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      if (content === null) rmSync(join(cwd, path))
      else writeFileSync(join(cwd, path), content)
    }
    git('add', '--all')
    git('commit', '--quiet', '--allow-empty', '--message', 'x')
  }
  git('init', '--quiet')
  write({ '.gitignore': 'coverage', ...before })
  write(changed)
  if (report !== null) {
    mkdirSync(join(cwd, 'packages/a/coverage'), { recursive: true })
    writeFileSync(join(cwd, 'packages/a/coverage/lcov.info'), report)
  }
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, base, 'packages/a'],
    { cwd, encoding: 'utf8' }
  )
  return { status, stdout, stderr }
}

const lcov = (file, ...lines) =>
  ['TN:', `SF:${file}`, ...lines, 'end_of_record'].join('\n')
const code = 'export const a = 1\nexport const b = 2\n'

test('passes when a test runs every changed line', () => {
  const { status } = check({
    changed: { 'packages/a/src/x.ts': code },
    report: lcov('src/x.ts', 'DA:1,1', 'DA:2,3', 'BRDA:1,0,0,1')
  })
  assert.equal(status, 0)
})

test('names a changed line that no test runs', () => {
  const { status, stdout } = check({
    changed: { 'packages/a/src/x.ts': code },
    report: lcov('src/x.ts', 'DA:1,1', 'DA:2,0')
  })
  assert.equal(status, 1)
  assert.match(stdout, /packages\/a\/src\/x\.ts:2 no test runs this line/)
  assert.doesNotMatch(stdout, /x\.ts:1 /)
})

test('names a changed line with a branch that no test takes', () => {
  for (const hits of ['0', '-']) {
    const { status, stdout } = check({
      changed: { 'packages/a/src/x.ts': code },
      report: lcov('src/x.ts', 'DA:1,1', 'DA:2,1', `BRDA:2,0,1,${hits}`)
    })
    assert.equal(status, 1)
    assert.match(stdout, /x\.ts:2 no test takes one of the branches/)
  }
})

test('names a changed function that no test calls, although its line runs', () => {
  const { status, stdout } = check({
    changed: {
      'packages/a/src/x.ts': 'export const a = () => 1\nexport const b = () => 2\n'
    },
    report: lcov(
      'src/x.ts',
      'FN:1,a',
      'FN:2,a',
      'FNDA:5,a',
      'FNDA:0,a',
      'DA:1,1',
      'DA:2,1'
    )
  })
  assert.equal(status, 1)
  assert.match(stdout, /x\.ts:2 no test calls this function/)
  assert.doesNotMatch(stdout, /x\.ts:1 /)
})

test('does not ask for tests of types and comments between code', () => {
  const lines = [
    "import { type A, type B } from 'a'",
    'import {',
    '  type C',
    "} from 'c'",
    '// a comment',
    '/* another */',
    '/**',
    ' * and another',
    ' */',
    'type D = {',
    '  a: A & B & C',
    '}',
    '',
    "export const glob = 'src/*.ts' // the code, not the comment",
    '/* here */ export const d = 1',
    '/* and',
    ' */ export const e = 1',
    '/*',
    'without a star',
    '*/',
    'export const text = `',
    '// not a comment',
    '',
    '`',
    'export enum F { G }',
    'export type H = string',
    'export declare const i: string',
    'export function j(a: string): void',
    'export function j() {}'
  ]
  const { stdout } = check({
    changed: { 'packages/a/src/x.ts': lines.join('\n') },
    report: lcov('src/x.ts', ...lines.map((_, i) => `DA:${i + 1},0`))
  })
  assert.deepEqual(stdout.match(/:\d+/g), [
    ':14',
    ':15',
    ':17',
    ':21',
    ':22',
    ':23',
    ':24',
    ':25',
    ':29'
  ])
})

test('tells the types in code from the code around them', () => {
  const lines = [
    "import type K from 'k'",
    'import L, {',
    '  type M',
    "} from 'l'",
    'interface N {',
    '  a: string',
    '}',
    'class O extends',
    '  L',
    '  implements N',
    '{',
    '  /** a comment */',
    '  b = new Map<',
    '    string,',
    '    N',
    '  >()',
    '}',
    "import {} from 'effect'",
    "export { type Q } from 'q'",
    "export type { R } from 'r'",
    'function s<',
    '  T extends string',
    '>() {}',
    'type P = string'
  ]
  const { stdout } = check({
    changed: { 'packages/a/src/x.ts': lines.join('\n') },
    report: lcov('src/x.ts', ...lines.map((_, i) => `DA:${i + 1},0`))
  })
  assert.deepEqual(stdout.match(/:\d+/g), [
    ':2',
    ':4',
    ':8',
    ':9',
    ':11',
    ':13',
    ':16',
    ':17',
    ':18',
    ':21',
    ':23'
  ])
})

test('sees a change in a file that git is told to treat as binary', () => {
  const { status } = check({
    before: { '.gitattributes': '*.ts -diff\n' },
    changed: { 'packages/a/src/x.ts': code }
  })
  assert.equal(status, 1)
})

test('takes a line that the report leaves out for a part of the line before it', () => {
  const { stdout } = check({
    changed: { 'packages/a/src/x.ts': "f('a' +\n  'b')\ng('c' +\n  'd')\n" },
    report: lcov('src/x.ts', 'DA:1,1', 'DA:3,0')
  })
  assert.deepEqual(stdout.match(/:\d+/g), [':3', ':4'])
})

test('names a changed line that goes on with a branch that no test takes', () => {
  const { stdout } = check({
    before: { 'packages/a/src/x.ts': "const a = b ? 'c' : `\nd\n`\n" },
    changed: { 'packages/a/src/x.ts': "const a = b ? 'c' : `\ne\n`\n" },
    report: lcov('src/x.ts', 'DA:1,1', 'BRDA:1,0,0,0')
  })
  assert.match(stdout, /x\.ts:2 no test takes one of the branches/)
})

test('does not take changed code for the name of a file', () => {
  const { stdout } = check({
    changed: {
      'packages/a/src/x.ts':
        'export const a = `\n++ b/packages/a/src/x.ts\n@@ -1 +9 @@`\n'
    },
    report: lcov('src/x.ts', 'DA:1,0', 'DA:2,0', 'DA:3,0')
  })
  assert.deepEqual(stdout.match(/:\d+/g), [':1', ':2', ':3'])
})

test('does not ask for tests of lines that did not change', () => {
  const { status } = check({
    before: { 'packages/a/src/x.ts': code },
    changed: { 'packages/a/src/x.ts': code + 'export const c = 3\n' },
    report: lcov('src/x.ts', 'DA:1,0', 'DA:2,0', 'DA:3,1')
  })
  assert.equal(status, 0)
})

test('fails for a changed file that the report does not have', () => {
  const { status, stdout } = check({ changed: { 'packages/a/src/x.ts': code } })
  assert.equal(status, 1)
  assert.match(stdout, /packages\/a\/src\/x\.ts is not in the coverage report/)
})

test('fails for changed code in a file that hides code from the report', () => {
  for (const comment of [
    'c8 ignore start',
    'v8 ignore next',
    'node:coverage disable'
  ]) {
    const { status, stdout } = check({
      changed: { 'packages/a/src/x.ts': `/* ${comment} */\n${code}` },
      report: lcov('src/x.ts', 'DA:1,1', 'DA:2,1', 'DA:3,1')
    })
    assert.equal(status, 1, comment)
    assert.match(stdout, /packages\/a\/src\/x\.ts hides code from the coverage report/)
  }
})

test('fails when there is no report', () => {
  const { status, stderr } = check({
    changed: { 'packages/a/src/x.ts': code },
    report: null
  })
  assert.notEqual(status, 0)
  assert.match(stderr, /packages\/a\/coverage\/lcov\.info/)
})

test('fails when git does not know the base', () => {
  const { status } = check({ changed: {}, base: 'nothing' })
  assert.notEqual(status, 0)
})

test('follows a file that is renamed and changed', () => {
  const { status, stdout } = check({
    before: { 'packages/a/src/old name.ts': code.repeat(9) },
    changed: {
      'packages/a/src/old name.ts': null,
      'packages/a/src/new name.ts': code.repeat(9) + 'export const c = 3\n'
    },
    report: lcov('src/new name.ts', 'DA:1,0', 'DA:19,0')
  })
  assert.equal(status, 1)
  assert.match(stdout, /new name\.ts:19 /)
  assert.doesNotMatch(stdout, /new name\.ts:1 /)
})

test('does not ask for tests of what has no code to run', () => {
  const { status, stdout } = check({
    before: {
      'packages/a/src/gone.ts': 'export const gone = true\n',
      'packages/a/src/shorter.ts': code + code
    },
    changed: {
      'packages/a/src/gone.ts': null,
      'packages/a/src/shorter.ts': code,
      'packages/a/src/types.ts': '// only types\nexport type A = { a: string }\n',
      'packages/a/src/types.mts': 'export type A = { a: string }\n',
      'packages/a/src/types.d.ts': 'declare const a: string\nexport {}\n',
      'packages/a/src/x.spec.ts': code,
      'packages/a/src/tests/helper.ts': code,
      'packages/a/test/helper.ts': code,
      'packages/a/e2e/imports.mjs': code,
      'packages/a/src/graph/generated/graphql.ts': code,
      'packages/a/vitest.config.ts': code,
      'packages/a/.mocharc.cjs': 'module.exports = {}\n',
      'packages/a/readme.md': 'text\n',
      'packages/b/src/x.ts': code
    }
  })
  assert.equal(stdout, '')
  assert.equal(status, 0)
})

test('asks for tests of code whose name only looks like a test or a setting', () => {
  for (const name of ['user-config.ts', 'load-test.ts', 'latest/x.ts']) {
    const { status } = check({ changed: { [`packages/a/src/${name}`]: code } })
    assert.equal(status, 1, name)
  }
})

test('fails when it cannot read the name of a changed file', () => {
  const { status, stderr } = check({
    changed: { 'packages/a/src/a.ts': code, 'packages/a/src/say "hi".ts': code },
    report: lcov('src/a.ts', 'DA:1,1', 'DA:2,1')
  })
  assert.notEqual(status, 0)
  assert.match(stderr, /say/)
})

test('does not take an enum for a type', () => {
  const { status } = check({
    changed: { 'packages/a/src/x.ts': 'export enum A {\n  B\n}\n' }
  })
  assert.equal(status, 1)
})
