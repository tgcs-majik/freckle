// third_party/garage is a copy of Garage's source, so that Garage can still be built when its
// site or its images disappear. Changes to it would be lost at the next update, so there are
// none: git gives the files the same ids as in Garage's own repository. The test reads the last
// commit, so commit a new copy before you run it.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const root = join(import.meta.dirname, '../..')
// From `git ls-tree v2.6.0` in https://git.deuxfleurs.fr/Deuxfleurs/garage
const ids = {
  'Cargo.lock': '55c65354bcded5387966542d0b29124494e2d842',
  'Cargo.toml': '37d182d354230a15f6daeb4ce097f77e2e2165c4',
  LICENSE: 'be3f7b28e564e7dd05eaf59d64adba1a4065ac0e',
  'README.md': 'a0f082a5b8eff54d9453999a7430f690c0a5bd33',
  fuzz: '7219efcd2ab31b2ef82c6fdd598647a30ecc84df',
  src: '9d30e027ec1bd11e95f73d8c4dc68854808e1275'
}

test('third_party/garage is unchanged', () => {
  const tree = execFileSync('git', ['ls-tree', 'HEAD:third_party/garage'], {
    cwd: root,
    encoding: 'utf8'
  })
  const vendored = tree
    .trimEnd()
    .split('\n')
    .map((line) => line.split(/\s+/))
  assert.deepEqual(
    Object.fromEntries(vendored.map(([, , id, name]) => [name, id])),
    ids
  )
})

test('development runs the version that is in third_party/garage', () => {
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const [, version] = read('third_party/garage/src/garage/Cargo.toml').match(
    /^version = "(.+)"$/m
  )
  const { image } = parse(read('docker-compose-deps.yml')).services.garage
  assert.equal(image.split('@')[0], `dxflrs/garage:v${version}`)
})
