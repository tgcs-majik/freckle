import { Server } from 'http'
import type { AddressInfo } from 'net'
import { fileURLToPath } from 'url'
import { expect, it, vi } from 'vitest'

it('starts on the port of the settings', async () => {
  vi.stubEnv('PROMETHEUS_METRICS_PORT', '0') // any free port
  const listen = vi.spyOn(Server.prototype, 'listen')

  await import('@/bin.js')

  expect(listen).toHaveBeenCalledExactlyOnceWith(0, '127.0.0.1')
  const server = listen.mock.contexts[0] as Server
  await vi.waitFor(() => expect(server.listening).toBe(true))
  const { port } = server.address() as AddressInfo
  expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)
})

it('finds the modules that are imported with @', async () => {
  const { resolve } = await import('@/aliasLoader.js')
  const next = vi.fn()
  resolve('@/server/server.js', {}, next)
  expect(next.mock.calls[0][0]).toBe(
    fileURLToPath(new URL('./server/server.js', import.meta.url))
  )
})
