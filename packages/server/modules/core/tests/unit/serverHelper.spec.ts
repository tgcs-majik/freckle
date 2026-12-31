import { packageRoot } from '@/bootstrap'
import { getRequestParameters } from '@/modules/core/helpers/server'
import { expect } from 'chai'
import type { IncomingMessage } from 'http'
import { spawnSync } from 'node:child_process'

const request = (url: string, originalUrl?: string) =>
  ({ url, originalUrl } as unknown as IncomingMessage)

describe('getRequestParameters @core', () => {
  it('returns the query parameters of the request url', () => {
    expect(getRequestParameters(request('/objects/1?a=1&b=two'))).to.deep.equal({
      a: '1',
      b: 'two'
    })
  })

  it('prefers the original url of a mounted express request', () => {
    expect(getRequestParameters(request('/?a=1', '/api/x?b=2'))).to.deep.equal({
      b: '2'
    })
  })

  it('collects a repeated parameter into an array', () => {
    expect(getRequestParameters(request('/x?id=1&id=2&other=3'))).to.deep.equal({
      id: ['1', '2'],
      other: '3'
    })
  })

  it('decodes escaped characters', () => {
    expect(getRequestParameters(request('/x?name=a%20b&plus=c+d'))).to.deep.equal({
      name: 'a b',
      plus: 'c d'
    })
  })

  it('returns nothing for a url without a query, or without a url', () => {
    expect(getRequestParameters(request('/x'))).to.deep.equal({})
    expect(getRequestParameters(request(''))).to.deep.equal({})
  })

  it('reads the query of a request target that is not a valid url', () => {
    expect(getRequestParameters(request('///?a=1'))).to.deep.equal({ a: '1' })
  })

  it('does not use an API that Node has deprecated', () => {
    // Node prints a deprecation only once per process, so this needs a process of its own
    const result = spawnSync(
      'yarn',
      [
        'tsx',
        '--import=./esmLoader.js',
        '--eval',
        "import('@/modules/core/helpers/server').then((m) => console.log(JSON.stringify(m.getRequestParameters({ url: '/x?a=1' }))))"
      ],
      {
        cwd: packageRoot,
        // The last two are emptied so that nothing inherited can silence a warning
        env: { ...process.env, TSX: 'true', NODE_OPTIONS: '', NODE_NO_WARNINGS: '' },
        encoding: 'utf8'
      }
    )

    expect(result.stdout.trim()).to.equal('{"a":"1"}')
    expect(result.stderr).to.not.include('DeprecationWarning')
  })
})
