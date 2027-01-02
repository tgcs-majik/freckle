import express from 'express'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import path from 'path'

/**
 * Stands in for the page of preview-frontend. It runs the script of the job when it loads an
 * object, and `window.draw` when it takes the pictures.
 */
export const page = `<!doctype html><link rel="icon" href="data:," /><script>
  window.draw = () => ({ durationSeconds: 1, screenshots: { 0: 'picture' } })
  window.load = async (job) => { await new Function('job', job.token)(job) }
  window.takeScreenshot = async () => window.draw()
</script>`

/** A folder with the page in it */
export const createPageFolder = () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'preview-page-'))
  writeFileSync(path.join(folder, 'index.html'), page)
  return { folder, remove: () => rmSync(folder, { recursive: true }) }
}

/** Serves the page at a free port */
export const servePage = async () => {
  const { folder, remove } = createPageFolder()
  const app = express().use(express.static(folder))
  const server = await new Promise<Server>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server))
  })
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise((resolve) => server.close(resolve))
      remove()
    }
  }
}
