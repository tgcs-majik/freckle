'use strict'

const dns = require('dns')
const http = require('http')
const https = require('https')
const { BlockList, isIP } = require('net')

const fetch = require('node-fetch')

const blockListOf = (type, ranges) => {
  const list = new BlockList()
  for (const range of ranges) {
    const [address, prefix] = range.split('/')
    list.addSubnet(address, Number(prefix), type)
  }
  return list
}

// https://www.iana.org/assignments/iana-ipv4-special-registry
const localRangesIPv4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.31.196.0/24',
  '192.52.193.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '192.175.48.0/24',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/3'
]
const localIPv4 = blockListOf('ipv4', localRangesIPv4)

// IPv6 addresses with an IPv4 address in their last 32 bits, such as NAT64 gives
const prefixesForIPv4 = ['::ffff:', '64:ff9b::']
const ipv4InIPv6 = blockListOf(
  'ipv6',
  prefixesForIPv4.map((prefix) => `${prefix}0.0.0.0/96`)
)
const localIPv4InIPv6 = blockListOf(
  'ipv6',
  prefixesForIPv4.flatMap((prefix) =>
    localRangesIPv4.map((range) => {
      const [address, bits] = range.split('/')
      return `${prefix}${address}/${96 + Number(bits)}`
    })
  )
)

// the internet has only 2000::/3, without the ranges for tunnels and documentation
const localIPv6 = blockListOf('ipv6', [
  '::/3',
  '2001::/23',
  '2001:db8::/32',
  '2002::/16',
  '3fff::/20',
  '4000::/2',
  '8000::/1'
])

const isLocal = (address) => {
  if (isIP(address) !== 6) return localIPv4.check(address, 'ipv4')
  const list = ipv4InIPv6.check(address, 'ipv6') ? localIPv4InIPv6 : localIPv6
  return list.check(address, 'ipv6')
}

const refusal =
  'Local network requests are not allowed. To allow, use ALLOW_LOCAL_NETWORK=true environment variable'

const refuseLocal = (address) => {
  if (isLocal(address)) throw new Error(refusal)
}

/** For the log: the messages of node-fetch have addresses in them, which can hold a secret */
const reasonOf = ({ name, message, code, type }) =>
  message.includes(refusal) ? refusal : [name, code || type].filter(Boolean).join(': ')

/** Refuses a name with any local address, and gives the connection the addresses that it checked */
const lookup = (hostname, options, callback) =>
  dns.lookup(hostname, options, (err, addresses) => {
    if (err) return callback(err)
    try {
      for (const { address } of addresses) refuseLocal(address)
    } catch (err) {
      return callback(err)
    }
    callback(null, addresses)
  })

/** node-fetch asks for an agent again for each redirect */
const agentForInternet = ({ protocol, hostname }) => {
  if (isIP(hostname)) refuseLocal(hostname) // there is no lookup of an address
  const { Agent } = protocol === 'https:' ? https : http
  return new Agent({ lookup, autoSelectFamily: true }) // which asks for all addresses
}

async function makeNetworkRequest({ url, data, headersData, logger }) {
  const httpSuccessCodes = [200, 201, 202, 204]
  const headers = { 'Content-Type': 'application/json' }
  for (const k in headersData) headers[k] = headersData[k]

  logger.info('attempting POST request.')
  const t0 = Date.now()

  try {
    const response = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(data),
      headers,
      agent: process.env.ALLOW_LOCAL_NETWORK === 'true' ? undefined : agentForInternet,
      follow: 2, // follow max 2 redirects (fetch defaults to 20)
      timeout: 10 * 1000, // timeout after 10sec (defaults to no timeout)
      size: 500 * 1000 // 500kb max response size, to accommodate various error responses (defaults to no limit)
    }).then(async (res) => ({ status: res.status, body: await res.text() }))

    logger.debug({ response }, 'Server responded.')
    const error =
      httpSuccessCodes.indexOf(response.status) === -1
        ? `HTTP response code: ${response.status}`
        : ''
    const success = httpSuccessCodes.indexOf(response.status) !== -1
    return {
      success,
      error,
      duration: (Date.now() - t0) / 1000,
      responseCode: response.status,
      responseBody: response.body
    }
  } catch (e) {
    return {
      success: false,
      error: reasonOf(e),
      duration: (Date.now() - t0) / 1000,
      responseCode: null,
      responseBody: null
    }
  }
}

module.exports = { makeNetworkRequest }
