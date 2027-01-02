import { afterEach, describe, expect, it, vi } from 'vitest'
import { SpeckleLoader, WorldTree } from '../src/index.js'

describe('Loading a model from a server', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('fails when the objects cannot be downloaded', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const root = {
      id: 'root',
      // eslint-disable-next-line camelcase
      speckle_type: 'Base',
      __closure: { child: 1 },
      // eslint-disable-next-line camelcase
      elements: [{ speckle_type: 'reference', referencedId: 'child' }]
    }
    vi.stubGlobal('window', {
      document: {},
      location: { search: '?useCache=false' }, // there is no IndexedDB here
      setTimeout,
      clearTimeout
    })
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response('', { status: 401 })
        : new Response(JSON.stringify(root))
    )

    const loader = new SpeckleLoader(
      new WorldTree(),
      'http://server.example/streams/project/objects/root',
      'token'
    )

    await expect(loader.load()).rejects.toThrow('You do not have access!')
    await new Promise((resolve) => setTimeout(resolve, 10))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })
})
