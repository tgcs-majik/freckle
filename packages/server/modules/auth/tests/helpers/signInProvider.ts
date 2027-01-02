/* eslint-disable camelcase */
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'

export type ProvidedUser = {
  email?: string
  name?: string
  given_name?: string
  family_name?: string
  bio?: string
}

/**
 * A small service to sign in with, that speaks OpenID Connect and the API of GitHub.
 * Whoever comes back with the code is `user`
 */
export const startSignInProvider = async () => {
  const clientId = 'speckle'
  const clientSecret = 'secret'
  const code = 'the code'
  const accessToken = 'access-token'
  const provider = { clientId, clientSecret, code, user: {} as ProvidedUser }

  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', use: 'sig' }

  const server = createServer(async (req, res) => {
    const answer = (status: number, body: unknown) =>
      res
        .writeHead(status, { 'Content-Type': 'application/json' })
        .end(JSON.stringify(body))

    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const form = new URLSearchParams(Buffer.concat(chunks).toString())

    switch (req.url) {
      case '/.well-known/openid-configuration':
        return answer(200, {
          issuer: url,
          authorization_endpoint: `${url}/authorize`,
          token_endpoint: `${url}/token`,
          userinfo_endpoint: `${url}/userinfo`,
          jwks_uri: `${url}/jwks`
        })
      case '/jwks':
        return answer(200, { keys: [jwk] })
      case '/token': {
        const login = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
        const isClient =
          req.headers.authorization === `Basic ${login}` ||
          (form.get('client_id') === clientId &&
            form.get('client_secret') === clientSecret)
        if (!isClient) return answer(401, { error: 'invalid_client' })
        if (form.get('code') !== code) return answer(400, { error: 'invalid_grant' })

        const idToken = await new SignJWT({})
          .setProtectedHeader({ alg: 'RS256' })
          .setIssuer(url)
          .setAudience(clientId)
          .setSubject('1')
          .setIssuedAt()
          .setExpirationTime('1m')
          .sign(privateKey)
        return answer(200, {
          access_token: accessToken,
          id_token: idToken,
          token_type: 'Bearer'
        })
      }
    }

    const { pathname, searchParams } = new URL(req.url!, url)
    const sentToken =
      searchParams.get('access_token') || req.headers.authorization?.split(' ')[1]
    if (sentToken !== accessToken) return answer(401, { error: 'invalid_token' })
    const { email, ...user } = provider.user
    switch (pathname) {
      case '/userinfo':
        return answer(200, { sub: '1', email, ...user })
      case '/user':
        return answer(200, { id: 1, login: 'username', ...user })
      case '/user/emails':
        return answer(200, [
          { email: 'other@example.org', primary: false },
          { email, primary: true }
        ])
      default:
        return answer(404, {})
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return Object.assign(provider, { url, stop: () => server.close() })
}
