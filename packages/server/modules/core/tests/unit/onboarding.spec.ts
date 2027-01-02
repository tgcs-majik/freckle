import {
  StreamCloneError,
  StreamInvalidAccessError
} from '@/modules/core/errors/stream'
import { createOnboardingStreamFactory } from '@/modules/core/services/streams/onboarding'
import { testLogger as logger } from '@/observability/logging'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

type Deps = Parameters<typeof createOnboardingStreamFactory>[0]

describe('The first project of a user @core', () => {
  const create = (
    deps: object,
    targetUserResourceAccessRules: object[] | null = null
  ) =>
    createOnboardingStreamFactory({
      getOnboardingBaseProject: async () => ({ id: 'base' }),
      cloneStream: async (userId: string, id: string) => ({ id: `${id} of ${userId}` }),
      createStreamReturnRecord: async ({ ownerId }: { ownerId: string }) => ({
        id: `empty of ${ownerId}`
      }),
      getUser: async () => ({ name: 'Ann Miller' }),
      updateStream: async (update: object) => update,
      ...deps
    } as unknown as Deps)({
      targetUserId: 'ann',
      targetUserResourceAccessRules,
      logger
    } as Parameters<ReturnType<typeof createOnboardingStreamFactory>>[0])

  it('is a copy of the example', async () => {
    expect(await create({})).to.include({
      id: 'base of ann',
      name: "Ann's First Project"
    })
  })

  it('is empty without an example, or if it cannot be copied', async () => {
    const cloneStream = async () => {
      throw new StreamCloneError('No')
    }
    const getOnboardingBaseProject = async () => undefined
    for (const deps of [{ cloneStream }, { getOnboardingBaseProject }]) {
      expect(await create(deps)).to.include({
        id: 'empty of ann',
        name: "Ann's First Project"
      })
    }
  })

  it('is not there after any other error', async () => {
    const cloneStream = async () => {
      throw new Error('The database is gone')
    }
    const error = await expectToThrow(() => create({ cloneStream }))
    expect(error.message).to.equal('The database is gone')
  })

  it('needs a token that may make projects', async () => {
    const error = await expectToThrow(() =>
      create({}, [{ id: 'other', type: 'project' }])
    )
    expect(error).to.be.instanceOf(StreamInvalidAccessError)
  })
})
