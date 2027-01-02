import { startServer } from '@/server/server.js'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('the port', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(['-1', 'http'])('cannot be %s', (port) => {
    vi.stubEnv('PROMETHEUS_METRICS_PORT', port)
    expect(() => startServer()).toThrow('Invalid port')
  })

  const errors = [
    { code: 'EACCES', syscall: 'listen', expected: 'exit 1' },
    { code: 'EADDRINUSE', syscall: 'listen', expected: 'exit 1' },
    { code: 'EOTHER', syscall: 'listen', expected: 'the error' },
    { code: 'EACCES', syscall: 'read', expected: 'the error' },
    { expected: 'the error' }
  ]
  it.each(errors)('stops for $code of $syscall: $expected', (params) => {
    const { expected, ...properties } = params
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`)
    })
    const { metricsServer } = startServer({ serveOnRandomPort: true })
    const error = Object.assign(new Error('the error'), properties)
    expect(() => metricsServer.emit('error', error)).toThrow(expected)
    metricsServer.close()
  })
})
