import { TokenCreateError } from '@/modules/core/errors/user'
import {
  createTokenFactory,
  validateTokenFactory
} from '@/modules/core/services/tokens'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

type ValidateDeps = Parameters<typeof validateTokenFactory>[0]
type ApiToken = NonNullable<Awaited<ReturnType<ValidateDeps['getApiTokenById']>>>

const never = async () => {
  throw new Error('This must not be used')
}

describe('Tokens @core', () => {
  /** Makes a token, and returns it with what is stored of it */
  const makeToken = async () => {
    const stored: Partial<ApiToken>[] = []
    const { token } = await createTokenFactory({
      storeApiToken: (async (t: Partial<ApiToken>) => {
        stored.push(t)
        return t
      }) as Parameters<typeof createTokenFactory>[0]['storeApiToken'],
      storeTokenScopes: async () => {},
      storeTokenResourceAccessDefinitions: never
    })({
      userId: 'user',
      name: 'token',
      scopes: ['streams:read'],
      lifespan: 60_000
    })
    return { token, stored: { ...stored[0], createdAt: new Date() } as ApiToken }
  }

  const validate = (
    token: string,
    stored: ApiToken | undefined,
    revoked: string[] = []
  ) =>
    validateTokenFactory({
      getApiTokenById: async () => stored,
      revokeUserTokenById: async (id) => {
        revoked.push(id)
        return true
      },
      getTokenAppInfo: async () => undefined,
      getTokenScopesById: async (tokenId) => [{ tokenId, scopeName: 'streams:read' }],
      getUserRole: async () => 'server:user',
      getTokenResourceAccessDefinitionsById: async () => [],
      updateApiToken: async () => stored!
    })(token)

  it('need a scope', async () => {
    const error = await expectToThrow(() =>
      createTokenFactory({
        storeApiToken: never,
        storeTokenScopes: never,
        storeTokenResourceAccessDefinitions: never
      })({ userId: 'user', name: 'token', scopes: [] })
    )
    expect(error).to.be.instanceOf(TokenCreateError)
    expect(error.message).to.include('No scopes provided')
  })

  it('are valid as a whole only', async () => {
    const { token, stored } = await makeToken()
    const invalid = { valid: false, tokenId: stored.id }

    expect(await validate(token, stored)).to.deep.include({
      valid: true,
      userId: 'user',
      scopes: ['streams:read'],
      tokenId: stored.id
    })
    expect(await validate(token.slice(0, -1), stored)).to.deep.equal(invalid)
    expect(await validate(token, undefined)).to.deep.equal(invalid)
  })

  it('are not valid once they are revoked or too old', async () => {
    const { token, stored } = await makeToken()
    const invalid = { valid: false, tokenId: stored.id }
    const revoked: string[] = []

    expect(await validate(token, { ...stored, revoked: true }, revoked)).to.deep.equal(
      invalid
    )
    expect(revoked).to.deep.equal([])

    const old = { ...stored, createdAt: new Date(Date.now() - 61_000) }
    expect(await validate(token, old, revoked)).to.deep.equal(invalid)
    expect(revoked).to.deep.equal([stored.id])
  })
})
