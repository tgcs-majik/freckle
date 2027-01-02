import type { User } from '@/modules/core/domain/users/types'
import {
  UserCreateError,
  UserUpdateError,
  UserValidationError
} from '@/modules/core/errors/user'
import { PasswordTooShortError } from '@/modules/core/errors/userinput'
import type { UserWithOptionalRole } from '@/modules/core/repositories/users'
import {
  changePasswordFactory,
  createUserFactory,
  updateUserAndNotifyFactory,
  validateUserPasswordFactory
} from '@/modules/core/services/users/management'
import { expectToThrow } from '@/test/assertionHelper'
import bcrypt from 'bcrypt'
import { expect } from 'chai'

const user = { id: 'user', name: 'Name', avatar: 'old' } as UserWithOptionalRole
const never = async () => {
  throw new Error('This must not be used')
}

describe('Changes of a user @core', () => {
  describe('the profile', () => {
    const save = async (
      update: Parameters<ReturnType<typeof updateUserAndNotifyFactory>>[1]
    ) => {
      const saved: Partial<User>[] = []
      await updateUserAndNotifyFactory({
        getUser: async () => user,
        updateUser: async (_id, change) => {
          saved.push(change)
          return user
        },
        emitEvent: async () => {}
      })('user', update)
      return saved
    }

    it('an empty picture removes the old one', async () => {
      expect(await save({ avatar: '' })).to.deep.equal([{ avatar: null }])
    })

    it('a picture is saved, and what is no picture changes nothing', async () => {
      const avatar = 'data:image/png;base64,iVBORw0KGgo='
      expect(await save({ avatar })).to.deep.equal([{ avatar }])

      expect(await save({ avatar: 'javascript:alert(1)' })).to.deep.equal([{}])
    })

    it('what is not given stays as it is', async () => {
      expect(await save({ name: 'New', bio: null })).to.deep.equal([{ name: 'New' }])
    })

    it('is not changed for a user who does not exist, or is gone by then', async () => {
      const update = (found: UserWithOptionalRole | null) =>
        updateUserAndNotifyFactory({
          getUser: async () => found,
          updateUser: async () => null,
          emitEvent: never
        })('user', { name: 'New' })

      const unknown = await expectToThrow(() => update(null))
      expect(unknown).to.be.instanceOf(UserUpdateError)
      expect(unknown.message).to.include('Attempting to update a non-existant user')

      const gone = await expectToThrow(() => update(user))
      expect(gone).to.be.instanceOf(UserUpdateError)
      expect(gone.message).to.include("Couldn't update user")
    })
  })

  describe('the password', () => {
    const change = (found: UserWithOptionalRole | null, newPassword: string) => {
      const saved: Partial<User>[] = []
      const run = () =>
        changePasswordFactory({
          getUser: async () => found,
          updateUser: async (_id, update) => {
            saved.push(update)
            return user
          }
        })({ id: 'user', newPassword })
      return { run, saved }
    }

    it('is kept as a hash only', async () => {
      const { run, saved } = change(user, 'long enough')
      await run()

      expect(saved).to.have.length(1)
      expect(Object.keys(saved[0])).to.deep.equal(['passwordDigest'])
      expect(await bcrypt.compare('long enough', saved[0].passwordDigest!)).to.be.true
    })

    it('needs a user and eight characters', async () => {
      const unknown = change(null, 'long enough')
      expect(await expectToThrow(unknown.run)).to.be.instanceOf(UserUpdateError)

      const short = change(user, '1234567')
      expect(await expectToThrow(short.run)).to.be.instanceOf(PasswordTooShortError)

      expect([...unknown.saved, ...short.saved]).to.be.empty
      await change(user, '12345678').run()
    })

    it('cannot be used by who signs in with another service', async () => {
      const error = await expectToThrow(() =>
        validateUserPasswordFactory({ getUserByEmail: async () => user })({
          email: 'user@example.org',
          password: 'long enough'
        })
      )
      expect(error).to.be.instanceOf(UserValidationError)
      expect(error.message).to.include('missing metadata')
    })
  })

  it('a user who was not saved gets no role and no email', async () => {
    const error = await expectToThrow(() =>
      createUserFactory({
        getServerInfo: never,
        findEmail: async () => undefined,
        storeUser: async () => undefined as unknown as User,
        countAdminUsers: never,
        storeUserAcl: never,
        validateAndCreateUserEmail: never,
        emitEvent: never
      })(
        { name: 'Name', email: 'user@example.org', password: 'long enough' },
        { allowPersonalEmail: true }
      )
    )
    expect(error).to.be.instanceOf(UserCreateError)
    expect(error.message).to.include("Couldn't create user")
  })
})
