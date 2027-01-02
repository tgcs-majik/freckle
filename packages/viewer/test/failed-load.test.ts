import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Loader,
  SpeckleLoader,
  Viewer,
  ViewerEvent,
  WorldTree,
  type SpeckleObject
} from '../src/index.js'

/* eslint-disable camelcase */
const url = 'http://server.example/streams/project/objects/root'
const reference = (referencedId: string) => ({
  speckle_type: 'reference',
  referencedId
})

/** The parts of a viewer that load and unload models: a whole one needs WebGL */
const createViewer = () => {
  const removed: string[] = []
  const events: string[] = []
  const viewer = Object.assign(Object.create(Viewer.prototype) as Viewer, {
    loaders: {} as Record<string, Loader>,
    tree: new WorldTree(),
    speckleRenderer: {
      cancelRenderTree: () => {},
      removeRenderTree: (id: string) => removed.push(id)
    },
    requestRender: () => {},
    emit: (event: ViewerEvent) => events.push(event)
  })
  return { viewer, tree: viewer.getWorldTree(), removed, events }
}

class TestLoader extends Loader {
  cancelled = false
  disposed = false

  constructor(private readonly run: () => Promise<boolean>) {
    super(url)
  }

  get resource() {
    return url
  }

  get finished() {
    return false
  }

  load() {
    return this.run()
  }

  cancel() {
    this.cancelled = true
  }

  dispose() {
    super.dispose()
    this.disposed = true
  }
}

const addModel = (tree: WorldTree) =>
  tree.addSubtree(tree.parse({ id: url, raw: { id: url }, atomic: true, children: [] }))

describe('Loading a model from a server', () => {
  const unhandled = vi.fn()

  beforeEach(() => {
    unhandled.mockReset()
    process.on('unhandledRejection', unhandled)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', {
      document: {},
      location: { search: '?useCache=false' }, // there is no IndexedDB here
      setTimeout,
      clearTimeout
    })
  })

  afterEach(() => {
    process.off('unhandledRejection', unhandled)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const expectRefusedLoad = async (root: SpeckleObject) => {
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response('', { status: 401 })
        : new Response(JSON.stringify(root))
    )
    const loader = new SpeckleLoader(new WorldTree(), url, 'token')

    await expect(loader.load()).rejects.toThrow('You do not have access!')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(unhandled).not.toHaveBeenCalled()
  }

  it('fails when the objects cannot be downloaded', async () => {
    await expectRefusedLoad({
      id: 'root',
      speckle_type: 'Base',
      __closure: { child: 1 },
      elements: [reference('child')]
    })
  })

  it('fails once when more objects are missing than are converted at a time', async () => {
    const ids = Array.from({ length: 202 }, (_, i) => `child${i}`)
    await expectRefusedLoad({
      id: 'root',
      speckle_type: 'Base',
      __closure: Object.fromEntries(ids.map((id) => [id, 1])),
      first: ids.slice(0, 100).map(reference),
      second: ids.slice(100, 201).map(reference),
      third: ids.slice(201).map(reference)
    })
  })
})

describe('A viewer', () => {
  it('forgets the loader of a model that cannot be loaded, and can unload the model', async () => {
    const { viewer, tree, removed } = createViewer()
    const loader = new TestLoader(() => {
      addModel(tree)
      return Promise.reject(new Error('no access'))
    })

    await expect(viewer.loadObject(loader, false)).rejects.toThrow('no access')

    expect(loader.disposed).toBe(true)
    expect(viewer).toHaveProperty('loaders', {})

    await viewer.unloadObject(url)

    expect(tree.findSubtree(url)).toBeNull()
    expect(removed).toEqual([url])
  })

  it('unloads a model while it is loading', async () => {
    const { viewer, tree, events } = createViewer()
    let finish: (built: boolean) => void = () => {}
    const loader = new TestLoader(() => {
      addModel(tree)
      return new Promise((resolve) => (finish = resolve))
    })
    const loading = viewer.loadObject(loader, false)

    await viewer.unloadObject(url)
    finish(false)
    await loading

    expect(loader.cancelled).toBe(true)
    expect(loader.disposed).toBe(true)
    expect(tree.findSubtree(url)).toBeNull()
    expect(events).toEqual([ViewerEvent.UnloadComplete])
  })

  it('keeps the new loader when a model is loaded again before the old one ended', async () => {
    const { viewer, tree } = createViewer()
    let finish: (built: boolean) => void = () => {}
    const first = new TestLoader(() => {
      addModel(tree)
      return new Promise((resolve) => (finish = resolve))
    })
    const second = new TestLoader(() => new Promise(() => {}))
    const loading = viewer.loadObject(first, false)
    await viewer.unloadObject(url)
    void viewer.loadObject(second, false)

    finish(false)
    await loading

    expect(first.disposed).toBe(true)
    expect(second.disposed).toBe(false)
    expect(viewer).toHaveProperty('loaders', { [url]: second })
  })
})
