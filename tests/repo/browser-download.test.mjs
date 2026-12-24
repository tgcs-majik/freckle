// Puppeteer downloads its browser as a zip archive when the packages are installed, and
// unpacks it with extract-zip. This checks that the extract-zip that Puppeteer gets unpacks a
// whole archive on the Node version in use. Run with: yarn test:repo
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { crc32 } from 'node:zlib'

const root = join(import.meta.dirname, '..', '..')
const requireFrom = (directory) => createRequire(join(directory, 'package.json'))
const puppeteerBrowsers = requireFrom(
  join(root, 'packages', 'preview-service')
).resolve('@puppeteer/browsers')
const extract = requireFrom(puppeteerBrowsers)('extract-zip')

/** A zip archive that holds the given `[name, content]` entries without compression */
const zip = (entries) => {
  const localParts = []
  const directoryParts = []
  let offset = 0

  for (const [name, content] of entries) {
    // version, flags, method, time, date, checksum, compressed size, size, name length
    const fields = Buffer.alloc(24)
    fields.writeUInt16LE(20, 0)
    fields.writeUInt16LE(0x21, 8)
    fields.writeUInt32LE(crc32(content), 10)
    fields.writeUInt32LE(content.length, 14)
    fields.writeUInt32LE(content.length, 18)
    fields.writeUInt16LE(name.length, 22)

    const local = Buffer.concat([
      Buffer.from('504b0304', 'hex'),
      fields,
      Buffer.alloc(2),
      Buffer.from(name),
      content
    ])
    const localOffset = Buffer.alloc(4)
    localOffset.writeUInt32LE(offset)
    directoryParts.push(
      Buffer.from('504b01021400', 'hex'),
      fields,
      Buffer.alloc(12),
      localOffset,
      Buffer.from(name)
    )
    localParts.push(local)
    offset += local.length
  }

  const directory = Buffer.concat(directoryParts)
  const end = Buffer.alloc(22)
  end.write('504b0506', 'hex')
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)

  return Buffer.concat([...localParts, directory, end])
}

const workDirectory = mkdtempSync(join(tmpdir(), 'browser-download-'))
after(() => rmSync(workDirectory, { recursive: true }))

for (const kilobytes of [1, 70, 1024]) {
  // Without the time limit, an extractor that stops part of the way never ends the test
  test(
    `an archive with a ${kilobytes} kB file is unpacked whole`,
    { timeout: 10_000 },
    async () => {
      const entries = [
        ['first.txt', Buffer.from('first')],
        ['large.bin', randomBytes(kilobytes * 1024)],
        ['last.txt', Buffer.from('last')]
      ]
      const archive = join(workDirectory, `${kilobytes}.zip`)
      const target = join(workDirectory, `${kilobytes}`)
      writeFileSync(archive, zip(entries))

      await extract(archive, { dir: target })

      assert.deepEqual(readdirSync(target).sort(), entries.map(([name]) => name).sort())
      for (const [name, content] of entries) {
        assert.ok(readFileSync(join(target, name)).equals(content), name)
      }
    }
  )
}
