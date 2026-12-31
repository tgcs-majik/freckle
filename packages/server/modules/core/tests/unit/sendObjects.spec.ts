import { sendObjects } from '@/modules/core/rest/sendObjects'
import { SpeckleObjectsStream } from '@/modules/core/rest/speckleObjectsStream'
import { testLogger } from '@/observability/logging'
import { expect } from 'chai'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

describe('sendObjects @core', () => {
  const send = async (
    parts: Parameters<typeof sendObjects>[0]['parts'],
    signal?: AbortSignal
  ) => {
    const app = express()
    app.get('/', (_req, res) =>
      sendObjects({
        parts,
        format: new SpeckleObjectsStream(true),
        contentType: 'text/plain',
        res,
        log: testLogger
      })
    )
    const server = app.listen(0)
    try {
      const { port } = server.address() as AddressInfo
      return await (await fetch(`http://127.0.0.1:${port}`, { signal })).text()
    } finally {
      server.close()
    }
  }

  it('sends the parts one after the other', async () => {
    const text = await send([
      () => [{ id: 'a', dataText: '1' }],
      async () => [
        { id: 'b', dataText: '2' },
        { id: 'c', dataText: '3' }
      ]
    ])
    expect(text).to.equal('a\t1\nb\t2\nc\t3\n')
  })

  it('starts no more parts after the client has left', async () => {
    let started = 0
    const parts = Array.from({ length: 100 }, () => async () => {
      started++
      await sleep(5)
      return []
    })
    const left = AbortSignal.timeout(50)
    await send(parts, left).catch(() => {})
    const startedWhenLeft = started
    await sleep(100)
    expect(started).to.be.within(1, startedWhenLeft + 5)
  })

  it('breaks off the answer when a part fails, so that it does not look complete', async () => {
    const error = await send([
      () => [{ id: 'a', dataText: '1' }],
      () => {
        throw new Error('the database is gone')
      }
    ]).catch((e: Error) => e)
    expect(error).to.be.instanceOf(TypeError)
  })
})
