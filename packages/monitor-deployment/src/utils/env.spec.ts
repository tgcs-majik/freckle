import * as env from '@/utils/env.js'
import { expect, it, vi } from 'vitest'

it('has a default for every setting', () => {
  const names = [
    ...['METRICS_HOST', 'LOG_LEVEL', 'PROMETHEUS_METRICS_PORT', 'NODE_ENV'],
    ...['PG_CONNECTION_STRING', 'LOG_PRETTY']
  ]
  for (const name of names) vi.stubEnv(name, undefined)

  expect(env.getMetricsHost()).toBe('127.0.0.1')
  expect(env.getLogLevel()).toBe('info')
  expect(env.getMetricsPort()).toBe('9092')
  expect(env.getPostgresConnectionString()).toBe(
    'postgres://speckle:speckle@127.0.0.1/speckle'
  )
  expect(env.isLogPretty()).toBe(false)
  expect(env.isProduction()).toBe(true)
  expect(env.isDevOrTestEnv()).toBe(false)
})
