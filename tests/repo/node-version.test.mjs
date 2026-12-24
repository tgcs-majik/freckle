// The Node version is written once, in .nvmrc. Everything else either reads that file or
// must agree with it. Run with: yarn test:repo
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import process from 'node:process'
import { test } from 'node:test'

const root = join(import.meta.dirname, '..', '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const major = read('.nvmrc').trim()

// Tracked files and new files that are not ignored, as paths relative to the root
const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard'],
  { cwd: root, encoding: 'utf8' }
)
  .split('\n')
  .filter(Boolean)

/** Every line of the given files that matches, as `path: line` */
const linesMatching = (paths, pattern) =>
  paths.flatMap((path) =>
    read(path)
      .split('\n')
      .filter((line) => pattern.test(line))
      .map((line) => `${path}: ${line.trim()}`)
  )

const dockerfiles = files.filter((path) => basename(path) === 'Dockerfile')
const workflows = files.filter((path) => /^\.github\/.*\.ya?ml$/.test(path))

test('.nvmrc holds a bare major version', () => {
  assert.match(major, /^\d+$/)
})

test('the running Node is the major that .nvmrc asks for', () => {
  assert.equal(process.versions.node.split('.')[0], major)
})

test('every engines.node field asks for the .nvmrc major', () => {
  const engines = files
    .filter((path) => basename(path) === 'package.json')
    .map((path) => [path, JSON.parse(read(path)).engines?.node])
    .filter(([, node]) => node !== undefined)

  assert.ok(engines.some(([path]) => path === 'package.json'))
  assert.deepEqual(
    engines.filter(([, node]) => node !== `^${major}.0.0`),
    []
  )
})

test('every @types/node version is for the .nvmrc major', () => {
  const versions = files
    .filter((path) => basename(path) === 'package.json')
    .flatMap((path) => {
      const { dependencies, devDependencies, resolutions } = JSON.parse(read(path))
      return [dependencies, devDependencies, resolutions]
        .map((group) => group?.['@types/node'])
        .filter((version) => version !== undefined)
        .map((version) => `${path}: ${version}`)
    })

  assert.ok(versions.some((version) => version.startsWith('package.json: ')))
  assert.deepEqual(
    versions.filter(
      (version) => !new RegExp(`: \\^?${major}\\.\\d+\\.\\d+$`).test(version)
    ),
    []
  )
})

test('every Node image in a Dockerfile is the one pinned image for its role', () => {
  // A stage may only start from a Node image through these two build arguments
  const digest = '@sha256:[0-9a-f]{64}'
  const allowed = {
    NODE_IMAGE: new RegExp(`^node:${major}-trixie-slim${digest}$`),
    NODE_DISTROLESS_IMAGE: new RegExp(
      `^gcr\\.io/distroless/nodejs${major}-debian13:nonroot${digest}$`
    )
  }

  const nodeImagesNotFromAnArgument = linesMatching(dockerfiles, /^FROM\s/)
    .map((line) => [line, line.match(/FROM\s+(?:--\S+\s+)*(\S+)/)[1]])
    .filter(([, image]) => /node/i.test(image))
    .filter(([, image]) => !Object.keys(allowed).includes(image.slice(2, -1)))
    .map(([line]) => line)
  assert.deepEqual(nodeImagesNotFromAnArgument, [])

  const defaults = {}
  for (const line of linesMatching(dockerfiles, /^ARG\s+NODE_\w*IMAGE=/)) {
    const [, name, value] = line.match(/ARG\s+(\w+)=(\S+)$/)
    assert.match(value, allowed[name], line)
    defaults[name] = (defaults[name] ?? new Set()).add(value)
  }

  assert.deepEqual(Object.keys(defaults).sort(), Object.keys(allowed).sort())
  for (const [name, values] of Object.entries(defaults)) {
    assert.equal(values.size, 1, `${name} has more than one value: ${[...values]}`)
  }
})

test('a Dockerfile that installs Node from a package repository takes the .nvmrc major', () => {
  const setupScripts = linesMatching(dockerfiles, /nodesource\.com\/setup_/)
  assert.ok(setupScripts.length > 0)
  assert.deepEqual(
    setupScripts.filter((line) => !line.includes(`/setup_${major}.x`)),
    []
  )
  assert.deepEqual(linesMatching(dockerfiles, /\bnodejs=/), [])
})

test('workflows read the Node version from .nvmrc', () => {
  const versionLines = linesMatching(workflows, /node-version/)
  assert.ok(versionLines.length > 0)
  assert.deepEqual(
    versionLines.filter((line) => !/node-version-file: ['"]?\.nvmrc['"]?$/.test(line)),
    []
  )
})

test('no other tool file pins its own Node version', () => {
  assert.deepEqual(linesMatching(['mise.toml'], /^\s*node\s*=/), [])
  assert.equal(
    linesMatching(['mise.toml'], /^idiomatic_version_file_enable_tools = \["node"\]$/)
      .length,
    1
  )
  assert.deepEqual(
    linesMatching(
      files.filter((path) => path.startsWith('.devcontainer/')),
      /typescript-node:/
    ).filter((line) => !new RegExp(`typescript-node:${major}-`).test(line)),
    []
  )
})
