import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { tshy: { exports: Record<string, string> } }

const entryPoints = Object.entries(packageJson.tshy.exports).filter(
  ([name, file]) =>
    file.endsWith('.ts') &&
    // Its folder moved to workers/previews, so nobody can import it
    name !== './previews'
)

// Other packages import these by name, and only notice a broken one when they run
it.each(entryPoints)('%s can be loaded', async (_name, file) => {
  await expect(import(`../${file}`)).resolves.toBeTypeOf('object')
})
