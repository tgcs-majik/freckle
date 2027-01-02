import { retry, TIME_MS } from '@speckle/shared'
import { beforeEachContext } from '@/test/hooks'
import { packageRoot } from '@/bootstrap'
import { expect } from 'chai'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'

describe('The process of the server @core', () => {
  let server: ChildProcess | undefined

  before(async () => {
    await beforeEachContext()
  })

  afterEach(() => {
    server?.kill('SIGKILL')
  })

  it('gets ready, and ends by itself when it is asked to stop', async () => {
    server = spawn(
      process.execPath,
      ['--import', 'tsx', '--import', './esmLoader.js', './run.ts'],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          PORT: '0', // any that is free
          BIND_ADDRESS: '127.0.0.1',
          LOG_LEVEL: 'info',
          LOG_PRETTY: 'false',
          LOG_FILTER: ''
        },
        stdio: ['ignore', 'pipe', 'ignore']
      }
    )
    let output = ''
    server.stdout!.on('data', (chunk: Buffer) => (output += chunk.toString()))
    const ended = once(server, 'close')

    await retry(
      async () => {
        const address = /running at (127\.0\.0\.1:\d+)/.exec(output)?.[1]
        const res = await fetch(`http://${address}/readiness`)
        expect(res.status).to.equal(200)
      },
      90,
      TIME_MS.second
    )

    server.kill('SIGTERM')
    const [code, signal] = await ended
    expect({ code, signal }).to.deep.equal({ code: null, signal: 'SIGTERM' })
    expect(output).to.include('...module shutdown finished')
  }).timeout(2 * TIME_MS.minute)
})
