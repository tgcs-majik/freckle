import { Material, MeshBasicMaterial } from 'three'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DiffExtension,
  UpdateFlags,
  VisualDiffMode,
  WorldTree,
  type IViewer
} from '../src/index.js'
import { GeometryType } from '../src/modules/batching/Batch.js'

describe('A comparison of two versions', () => {
  let comparison: DiffExtension
  let drawn: number[] // how opaque the added object is, each time it is drawn
  let rendered: UpdateFlags[]

  beforeEach(() => {
    drawn = []
    rendered = []
    // The parts that draw, as the real ones need WebGL
    const renderer = {
      pipeline: { getPass: () => [] },
      getBatchMaterial: () => new MeshBasicMaterial(),
      setMaterial: (_views: unknown, material: Material) =>
        drawn.push(material.opacity),
      resetMaterials: () => {}
    }
    comparison = new DiffExtension({
      getWorldTree: () => new WorldTree(),
      getRenderer: () => renderer,
      requestRender: (flags: UpdateFlags) => rendered.push(flags)
    } as unknown as IViewer)
    const added = { batchId: 'batch', geometryType: GeometryType.MESH }
    Object.assign(comparison, {
      _visualDiff: { added: [added], removed: [], modifiedOld: [], modifiedNew: [] }
    })
  })

  it('shows the same when it is opened again', async () => {
    comparison.updateVisualDiff(0, VisualDiffMode.PLAIN)
    await comparison.undiff()
    comparison.updateVisualDiff(0, VisualDiffMode.PLAIN)

    expect(drawn).toEqual([1, 1])
  })

  it.each([0, undefined])(
    'stays at its time when its colours are switched off with the time %s',
    (time) => {
      comparison.updateVisualDiff(0, VisualDiffMode.COLORED)
      comparison.updateVisualDiff(time, VisualDiffMode.PLAIN)

      expect(drawn).toEqual([1, 1])
    }
  )

  it('draws the shadows again when objects appear or disappear', () => {
    const all = UpdateFlags.RENDER_RESET | UpdateFlags.SHADOWS
    comparison.updateVisualDiff(1, VisualDiffMode.PLAIN)
    comparison.updateVisualDiff(0.5, VisualDiffMode.COLORED)
    comparison.updateVisualDiff(0.6)
    comparison.updateVisualDiff(1)

    expect(rendered).toEqual([all, all, UpdateFlags.RENDER, all])
  })
})
