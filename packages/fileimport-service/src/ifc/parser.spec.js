import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const packageRoot = path.resolve(import.meta.dirname, '../..')
const model = path.join(packageRoot, 'src/ifc-dotnet/ifcs/steelplates.ifc')
const logger = { info() {}, debug() {}, warn() {}, error() {} }

describe('IFCParser', () => {
  it('parses a model in a Node process that started with a global fetch', async () => {
    expect(typeof globalThis.fetch).toEqual('function')

    const { IFCParser } = await import('@/ifc/parser.js')
    const saved = []
    const serverApi = { saveObjectBatch: async (objects) => saved.push(...objects) }
    const parser = new IFCParser({ serverApi, fileId: 'a-file', logger })
    const result = await parser.parse(fs.readFileSync(model))

    expect(typeof globalThis.fetch).toEqual('undefined')
    expect(result.id).toMatch(/^[0-9a-f]{32}$/)
    expect(saved.map((object) => object.id)).toContain(result.id)
  })

  // The reason for src/ifc/noGlobalFetch.js. When this stops failing, that file can go.
  it('needs the global fetch gone: web-ifc alone cannot open a model', () => {
    const openModel = `
      import fs from 'node:fs'
      import WebIFC from 'web-ifc/web-ifc-api-node.js'
      const api = new WebIFC.IfcAPI()
      api.SetWasmPath('./', false)
      await api.Init()
      api.OpenModel(new Uint8Array(fs.readFileSync(${JSON.stringify(model)})))`
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '--eval', openModel],
      { cwd: packageRoot, env: { ...process.env, NODE_OPTIONS: '' }, encoding: 'utf8' }
    )

    expect(result.stderr).toContain('Failed to parse URL')
    expect(result.status).not.toEqual(0)
  })
})
