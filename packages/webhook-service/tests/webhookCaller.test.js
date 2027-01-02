'use strict'

const assert = require('node:assert/strict')
const dns = require('node:dns')
const { once } = require('node:events')
const http = require('node:http')
const { BlockList, isIP } = require('node:net')
const { text } = require('node:stream/consumers')
const { after, afterEach, before, beforeEach, mock, test } = require('node:test')
const { makeNetworkRequest } = require('../src/webhookCaller')

const logger = { info: () => {}, debug: () => {} }
const call = (url) =>
  makeNetworkRequest({ url, data: { a: 1 }, headersData: { 'X-TEST': 'yes' }, logger })

/** What the servers got */
let requests = []
/** How they answer, by path */
const answers = {
  '/': (res) => res.end('hello'),
  '/broken': (res) => res.writeHead(500).end('broken'),
  '/redirect': (res) => res.writeHead(307, { location: '/' }).end(),
  '/redirect-to-itself?key=secret': (res) =>
    res.writeHead(307, { location: '/redirect-to-itself?key=secret' }).end(),
  '/bad-redirect': (res) =>
    res.writeHead(307, { location: 'HTTPS://[bad]/?key=secret' }).end(),
  '/to-local-address': (res) =>
    res.writeHead(307, { location: `http://127.0.0.2:${port}/` }).end(),
  '/to-local-name': (res) =>
    res.writeHead(307, { location: `http://local.test:${port}/` }).end()
}

let port
const servers = ['127.0.0.1', '127.0.0.2'].map((address) => ({
  address,
  server: http.createServer(async (req, res) => {
    const { method, url, headers } = req
    requests.push({ address, method, url, headers, body: await text(req) })
    answers[url](res)
  })
}))

before(async () => {
  for (const { address, server } of servers) {
    server.listen(port ?? 0, address)
    await once(server, 'listening')
    port = server.address().port
  }
})
after(() => servers.forEach(({ server }) => server.close()))

beforeEach(() => {
  requests = []
  const names = {
    'public.test': ['127.0.0.1'],
    'local.test': ['127.0.0.2'],
    'local-last.test': ['127.0.0.1', '127.0.0.2'],
    'local-first.test': ['127.0.0.2', '127.0.0.1'],
    'local-ipv6.test': ['127.0.0.1', '::1']
  }
  mock.method(dns, 'lookup', (name, options, callback = options) => {
    const addresses = names[name]?.map((address) => ({
      address,
      family: isIP(address)
    }))
    callback(
      addresses
        ? null
        : Object.assign(new Error(`no address for ${name}`), { code: 'ENOTFOUND' }),
      addresses
    )
  })
  // of the addresses that a test can use, 127.0.0.1 plays one on the internet
  const { check } = BlockList.prototype
  mock.method(BlockList.prototype, 'check', function (address, family) {
    return address !== '127.0.0.1' && check.call(this, address, family)
  })
})
afterEach(() => {
  mock.restoreAll()
  delete process.env.ALLOW_LOCAL_NETWORK
})

test('posts the data and gives back the answer', async () => {
  const { duration, ...result } = await call(`http://public.test:${port}/`)

  assert.deepEqual(result, {
    success: true,
    error: '',
    responseCode: 200,
    responseBody: 'hello'
  })
  assert.ok(duration >= 0 && duration < 10)
  const [{ method, headers, body }] = requests
  assert.equal(method, 'POST')
  assert.equal(headers['content-type'], 'application/json')
  assert.equal(headers['x-test'], 'yes')
  assert.deepEqual(JSON.parse(body), { a: 1 })
})

test('follows a redirect to another address on the internet', async () => {
  const { success } = await call(`http://public.test:${port}/redirect`)
  assert.equal(success, true)
  assert.deepEqual(
    requests.map(({ url }) => url),
    ['/redirect', '/']
  )
})

test('tells that the server refused the call', async () => {
  const result = await call(`http://public.test:${port}/broken`)
  assert.equal(result.success, false)
  assert.equal(result.error, 'HTTP response code: 500')
  assert.equal(result.responseCode, 500)
  assert.equal(result.responseBody, 'broken')
})

test('tells that the name has no address', async () => {
  const result = await call(`http://unknown.test:${port}/`)
  assert.equal(result.success, false)
  assert.match(result.error, /ENOTFOUND/)
  assert.equal(result.responseCode, null)
})

test('calls a server over TLS', async () => {
  const result = await call(`https://public.test:${port}/`)
  assert.equal(result.success, false)
  assert.match(result.error, /SSL|EPROTO/) // the server here has no certificate
  assert.deepEqual(requests, [])
})

test('does not reach the local network', async (t) => {
  const urls = [
    `http://local.test:${port}/`,
    `https://local.test:${port}/`,
    `http://local-last.test:${port}/`,
    `http://local-first.test:${port}/`,
    `http://local-ipv6.test:${port}/`,
    `http://127.0.0.2:${port}/`,
    `https://127.0.0.2:${port}/`,
    `http://public.test:${port}/to-local-address`,
    `http://public.test:${port}/to-local-name`
  ]
  for (const url of urls) {
    await t.test(url, async () => {
      const { success, error } = await call(url)
      assert.equal(success, false)
      assert.match(error, /Local network requests are not allowed/)
      assert.ok(requests.every(({ address }) => address === '127.0.0.1'))
    })
  }
})

test('keeps the address of a webhook, which can hold a secret, out of its errors', async (t) => {
  const urls = {
    'a refused address': [`http://local.test:${port}/?key=secret`, /Local network/],
    'an unknown name': [`http://unknown.test:${port}/?key=secret`, /ENOTFOUND/],
    'too many redirects': [
      `http://public.test:${port}/redirect-to-itself?key=secret`,
      /max-redirect/
    ],
    'a bad redirect': [`http://public.test:${port}/bad-redirect`, /invalid-redirect/],
    'another protocol': ['ftp://public.test/?key=secret', /^TypeError$/]
  }
  for (const [name, [url, reason]] of Object.entries(urls)) {
    await t.test(name, async () => {
      const { success, error } = await call(url)
      assert.equal(success, false)
      assert.match(error, reason)
      assert.doesNotMatch(error, /secret/)
    })
  }
})

test('connects to the address that it checked', async () => {
  await call(`http://public.test:${port}/`)
  assert.equal(dns.lookup.mock.callCount(), 1)
})

test('knows which addresses are on the internet', async (t) => {
  const expect = async (addresses, expected) => {
    for (const address of addresses)
      await t.test(address, async () => {
        mock.method(http.Agent.prototype, 'createConnection', () => {
          throw Object.assign(new Error(), { code: 'WOULD_CONNECT' })
        })
        const { error } = await call(`http://${address}/`)
        assert.match(error, expected)
      })
  }
  await expect(
    [
      ...['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.1.2.3', '169.254.169.254'],
      ...['172.31.255.255', '192.0.0.1', '192.0.2.1', '192.31.196.1', '192.52.193.1'],
      ...['192.88.99.1', '192.168.1.1', '192.175.48.1', '198.19.0.1', '198.51.100.1'],
      ...['203.0.113.1', '224.0.0.1', '255.255.255.255'],
      ...['2130706434', '0x7f.1.1', '127.2'],
      ...['[::]', '[::1]', '[2001::1]', '[2001:db8::1]', '[2002:a00:1::]', '[3fff::1]'],
      ...['[4000::1]', '[fc00::1]', '[fd12::1]', '[fe80::1]', '[ff02::1]'],
      // with an IPv4 address inside
      ...['[::ffff:127.0.0.1]', '[::ffff:10.0.0.1]', '[64:ff9b::10.0.0.1]']
    ],
    /Local network requests are not allowed/
  )
  await expect(
    [
      ...['1.1.1.1', '11.0.0.1', '100.128.0.1', '172.32.0.1', '192.1.0.1', '223.1.1.1'],
      ...['[2001:200::1]', '[2606:4700::1111]', '[2a00:1450::1]'],
      ...['[::ffff:1.1.1.1]', '[64:ff9b::1.1.1.1]']
    ],
    /WOULD_CONNECT/
  )
})

test('reaches the local network only when it may', async () => {
  const url = `http://127.0.0.2:${port}/`
  process.env.ALLOW_LOCAL_NETWORK = 'false'
  assert.equal((await call(url)).success, false)
  process.env.ALLOW_LOCAL_NETWORK = 'true'
  assert.equal((await call(url)).success, true)
})
