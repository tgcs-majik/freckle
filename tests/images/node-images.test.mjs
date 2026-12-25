// The two pinned Node images must hold the Node version in .nvmrc. A digest does not say what
// it contains, and Docker follows the digest and not the tag in front of it, so this starts
// each image. It needs Docker and the network. Run with: yarn test:images
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '..', '..')
const read = (path) => readFileSync(join(root, path), 'utf8')
const major = read('.nvmrc').trim()

// tests/repo/node-version.test.mjs checks that every Dockerfile has the same two values
const dockerfile = read('packages/server/Dockerfile')
const imageOf = (argument) => {
  const line = dockerfile.match(
    new RegExp(`^[ \\t]*ARG[ \\t]+${argument}=["']?([^\\s"']+)["']?[ \\t]*$`, 'im')
  )
  assert.ok(line, `packages/server/Dockerfile has no ARG ${argument}=<image>`)
  return line[1]
}

const nodeVersionIn = (image, node) =>
  execFileSync(
    'docker',
    ['run', '--rm', '--entrypoint', node, image, '--print', 'process.versions.node'],
    { encoding: 'utf8' }
  ).trim()

const images = [
  ['NODE_IMAGE', 'node'],
  ['NODE_DISTROLESS_IMAGE', '/nodejs/bin/node']
]

for (const [argument, node] of images) {
  test(`${argument} holds the Node version that .nvmrc asks for`, () => {
    assert.equal(nodeVersionIn(imageOf(argument), node).split('.')[0], major)
  })
}
