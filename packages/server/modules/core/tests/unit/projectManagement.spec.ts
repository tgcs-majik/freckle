import type { Stream } from '@/modules/core/domain/streams/types'
import {
  StreamInvalidAccessError,
  StreamNotFoundError,
  StreamUpdateError
} from '@/modules/core/errors/stream'
import { TokenResourceIdentifierType } from '@/modules/core/domain/tokens/types'
import {
  createStreamReturnRecordFactory,
  deleteStreamAndNotifyFactory,
  updateStreamAndNotifyFactory
} from '@/modules/core/services/streams/management'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

const never = async () => {
  throw new Error('This must not be used')
}

describe('Refused changes of a project @core', () => {
  it('none is made with a token for other projects', async () => {
    const error = await expectToThrow(() =>
      createStreamReturnRecordFactory({
        createStream: never,
        inviteUsersToProject: never,
        storeProjectRole: never,
        emitEvent: never
      })({
        name: 'House',
        ownerId: 'user',
        ownerResourceAccessRules: [
          { id: 'another', type: TokenResourceIdentifierType.Project }
        ]
      })
    )
    expect(error).to.be.instanceOf(StreamInvalidAccessError)
  })

  it('nothing is deleted if it is not there', async () => {
    const error = await expectToThrow(() =>
      deleteStreamAndNotifyFactory({
        getStream: async () => undefined,
        getStreamCollaborators: never,
        deleteAllResourceInvites: never,
        deleteProjectAndCommits: never,
        emitEvent: never
      })('gone', 'user')
    )
    expect(error).to.be.instanceOf(StreamNotFoundError)
  })

  it('nothing is changed if it is not there', async () => {
    const error = await expectToThrow(() =>
      updateStreamAndNotifyFactory({
        getStream: async () => undefined,
        updateStream: never,
        emitEvent: never
      })({ id: 'gone', name: 'New' }, 'user')
    )
    expect(error).to.be.instanceOf(StreamUpdateError)
    expect(error.message).to.include('Stream not found')
  })

  it('no news is sent if nothing was changed', async () => {
    const project = { id: 'project', name: 'Old' } as Stream
    const answer = await updateStreamAndNotifyFactory({
      getStream: async () => project,
      updateStream: async () => null,
      emitEvent: never
    })({ id: 'project' }, 'user')
    expect(answer).to.equal(project)
  })
})
