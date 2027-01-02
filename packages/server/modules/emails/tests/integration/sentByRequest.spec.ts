import { EmailsEvents } from '@/modules/emails/domain/events'
import type { EmailOptions } from '@/modules/emails/domain/types'
import { sendEmail } from '@/modules/emails/services/sending'
import { getEventBus } from '@/modules/shared/services/eventBus'
import { testLogger as logger } from '@/observability/logging'
import { enterNewRequestContext } from '@/observability/utils/requestContext'
import { beforeEachContext } from '@/test/hooks'
import { AsyncResource } from 'node:async_hooks'
import { expect } from 'chai'

describe('Emails sent by a request @emails', () => {
  before(async () => {
    await beforeEachContext()
  })

  /** Sends emails in a context of its own, and returns their ids */
  const send = async (context: Parameters<typeof enterNewRequestContext>[0]) => {
    const ids: (string | undefined)[] = []
    const quit = getEventBus().listen(EmailsEvents.Sent, ({ payload }) => {
      ids.push((payload.options as EmailOptions).speckleEmailId)
    })
    await new AsyncResource('test').runInAsyncScope(async () => {
      enterNewRequestContext(context)
      const mail = { subject: 'Hello', text: 'Hi', html: '<b>Hi</b>' }
      for (const to of ['ada@example.org', ['bob@example.org'], 'eve@example.org']) {
        expect(await sendEmail({ ...mail, to })).to.equal(true)
      }
    })
    quit()
    return ids
  }

  it('can be traced back to it, and differ from each other', async () => {
    const ids = await send({ reqId: 'request', logger })

    expect(ids).to.have.length(3)
    for (const id of ids) expect(id).to.match(/^request_.{4}$/)
    // two may be the same by chance
    expect(new Set(ids).size).to.be.greaterThan(1)
  })

  it('have no such id if a scheduled task sends them', async () => {
    expect(await send({ taskId: 'task', taskName: 'Digest', logger })).to.deep.equal([
      undefined,
      undefined,
      undefined
    ])
  })
})
