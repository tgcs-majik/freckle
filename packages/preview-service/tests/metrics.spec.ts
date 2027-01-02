import { describe, expect, it, vi } from 'vitest'
import express from 'express'
import supertest from 'supertest'
import { Registry } from 'prom-client'
import { initMetrics, initPrometheusRegistry } from '@/metrics.js'

const broken = (error: unknown) =>
  Object.assign(new Registry(), { metrics: vi.fn().mockRejectedValue(error) })

describe.sequential('Metrics', () => {
  it('can be set up twice', async () => {
    const registry = initPrometheusRegistry()
    const app = express()
    await initMetrics({ app, registry })

    expect(initPrometheusRegistry()).toBe(registry)
    await initMetrics({ app: express(), registry })
    await supertest(app).get('/metrics').expect(200)
  })

  it.each([
    [new Error('no numbers'), 'no numbers'],
    ['text', 'text']
  ])('answer with what is wrong: %s', async (error, text) => {
    const app = express()
    await initMetrics({ app, registry: broken(error) })

    const res = await supertest(app).get('/metrics').expect(500)

    expect(res.text).toBe(text)
  })
})
