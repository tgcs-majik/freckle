import type { AuthContext } from '@/modules/shared/authz'
import {
  validatePermissionsReadStreamFactory,
  validatePermissionsWriteStreamFactory
} from '@/modules/core/services/streams/auth'
import { DatabaseError, ForbiddenError } from '@/modules/shared/errors'
import { validateScopesFactory } from '@/modules/shared/services/auth'
import { Roles, Scopes } from '@speckle/shared'
import { expect } from 'chai'

type Request = Parameters<ReturnType<typeof validatePermissionsReadStreamFactory>>[1]

describe('Who may download and upload the objects of a project @core', () => {
  const ann = {
    auth: true,
    userId: 'ann',
    role: Roles.Server.User,
    scopes: [Scopes.Streams.Read, Scopes.Streams.Write]
  }
  const nobody = { auth: false }

  /** Asks for a project that only ann may use, as far as the rights are checked at all */
  const ask = async (
    what: 'read' | 'write',
    context: Partial<AuthContext> | undefined,
    {
      visibility = 'private',
      error
    }: { visibility?: string | null; error?: Error } = {}
  ) => {
    const deps = {
      getStream: async () => (visibility ? { id: 'project', visibility } : undefined),
      validateScopes: validateScopesFactory(),
      authorizeResolver: async (userId: unknown) => {
        if (error) throw error
        if (userId !== 'ann') throw new ForbiddenError('Not yours')
      }
    } as unknown as Parameters<typeof validatePermissionsReadStreamFactory>[0]
    const log = { info: () => {}, debug: () => {} }
    const validate =
      what === 'read'
        ? validatePermissionsReadStreamFactory(deps)
        : validatePermissionsWriteStreamFactory(deps)
    const { result, status } = await validate('project', {
      context,
      log
    } as unknown as Request)
    expect(result).to.equal(status === 200)
    return status
  }

  it('is who has a role in it', async () => {
    expect(await ask('read', ann)).to.equal(200)
    expect(await ask('write', ann)).to.equal(200)
    expect(await ask('read', { ...ann, userId: 'bob' })).to.equal(401)
    expect(await ask('write', { ...ann, userId: 'bob' })).to.equal(401)
  })

  it('is everybody for the download of a public project', async () => {
    expect(await ask('read', nobody, { visibility: 'public' })).to.equal(200)
    expect(await ask('write', nobody, { visibility: 'public' })).to.equal(401)
  })

  it('is nobody without a token that may do it', async () => {
    for (const context of [
      nobody,
      { ...ann, scopes: [] },
      { ...ann, role: Roles.Server.ArchivedUser }
    ]) {
      expect(await ask('read', context)).to.equal(401)
      expect(await ask('write', context)).to.equal(401)
    }
    expect(await ask('write', undefined)).to.equal(401)
  })

  it('is told that a project does not exist only with an account', async () => {
    expect(await ask('read', ann, { visibility: null })).to.equal(404)
    expect(await ask('read', nobody, { visibility: null })).to.equal(401)
  })

  it('is not decided while the database does not answer', async () => {
    const error = new DatabaseError('No answer')
    expect(await ask('read', ann, { error })).to.equal(500)
    expect(await ask('write', ann, { error })).to.equal(500)
  })
})
