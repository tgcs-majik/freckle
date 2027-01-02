import { expect, it, vi } from 'vitest'

it('looks for the regions in multiregion.json', async () => {
  vi.stubEnv('FF_WORKSPACES_MULTI_REGION_ENABLED', 'true')
  vi.stubEnv('MULTI_REGION_CONFIG_PATH', undefined)
  process.chdir('/') // the folder of the package can have this file
  const { getDbClients } = await import('@/clients/knex.js')
  await expect(getDbClients()).rejects.toThrow('not found at path: multiregion.json')
})
