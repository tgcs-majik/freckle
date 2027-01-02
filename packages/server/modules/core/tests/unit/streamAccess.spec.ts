import {
  addOrUpdateStreamCollaboratorFactory,
  removeStreamCollaboratorFactory,
  validateStreamAccessFactory
} from '@/modules/core/services/streams/access'
import { StreamInvalidAccessError } from '@/modules/core/errors/stream'
import { ForbiddenError, LogicError } from '@/modules/shared/errors'
import { expectToThrow } from '@/test/assertionHelper'
import { Roles } from '@speckle/shared'
import { expect } from 'chai'

const never = async () => {
  throw new Error('This must not be used')
}

describe('Access to a project @core', () => {
  const validate = (error?: Error) => {
    const asked: unknown[][] = []
    const run = validateStreamAccessFactory({
      authorizeResolver: async (...args) => {
        asked.push(args)
        if (error) throw error
      }
    })
    return { run, asked }
  }

  it('asks for the role of a reviewer if none is named', async () => {
    const { run, asked } = validate()

    expect(await run(undefined, 'project', undefined, null)).to.be.true
    expect(await run('user', 'project', Roles.Stream.Owner, null)).to.be.true
    expect(asked).to.deep.equal([
      [null, 'project', Roles.Stream.Reviewer, null],
      ['user', 'project', Roles.Stream.Owner, null]
    ])
  })

  it('knows the roles of a project only', async () => {
    const { run, asked } = validate()
    const error = await expectToThrow(() =>
      run('user', 'project', Roles.Server.Admin, null)
    )

    expect(error).to.be.instanceOf(LogicError)
    expect(error.message).to.include('Unexpected stream role')
    expect(asked).to.be.empty
  })

  it('answers the same for a project one may not see and one that is not there', async () => {
    for (const reason of [
      new ForbiddenError('You are not authorized'),
      new Error('Resource of type streams with ID project not found')
    ]) {
      const error = await expectToThrow(() =>
        validate(reason).run('user', 'project', Roles.Stream.Owner, null)
      )
      expect(error).to.be.instanceOf(StreamInvalidAccessError)
      expect(error.message).to.equal('User does not have required access to stream')
    }
  })

  it('passes on an error that is not about access', async () => {
    const reason = new Error('The database is gone')
    const error = await expectToThrow(() =>
      validate(reason).run('user', 'project', Roles.Stream.Owner, null)
    )
    expect(error).to.equal(reason)
  })

  it('nobody can be given a role that a project does not have', async () => {
    const error = await expectToThrow(() =>
      addOrUpdateStreamCollaboratorFactory({
        validateStreamAccess: never,
        getUser: never,
        grantStreamPermissions: never,
        getStreamRoles: never,
        emitEvent: never
      })('project', 'user', Roles.Server.Admin, 'owner', null)
    )
    expect(error).to.be.instanceOf(LogicError)
    expect(error.message).to.include('Unexpected stream role')
  })

  it('no news is sent if the project is gone when somebody is removed', async () => {
    const error = await expectToThrow(() =>
      removeStreamCollaboratorFactory({
        validateStreamAccess: async () => true,
        isStreamCollaborator: never,
        revokeStreamPermissions: async () => undefined,
        getStreamRoles: async () => ({ project: Roles.Stream.Reviewer }),
        emitEvent: never
      })('project', 'user', 'owner', null)
    )
    expect(error).to.be.instanceOf(LogicError)
    expect(error.message).to.include('Stream not found')
  })
})
