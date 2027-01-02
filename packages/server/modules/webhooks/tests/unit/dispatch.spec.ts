import type { Webhook } from '@/modules/webhooks/domain/types'
import {
  createWebhookFactory,
  dispatchStreamEventFactory
} from '@/modules/webhooks/services/webhooks'
import { expect } from 'chai'

type DispatchDeps = Parameters<typeof dispatchStreamEventFactory>[0]
type CreateDeps = Parameters<typeof createWebhookFactory>[0]

const buildWebhook = (overrides: Partial<Webhook> = {}) =>
  ({
    id: 'hook',
    streamId: 'project',
    url: 'https://receiver.example',
    description: 'news',
    secret: 'secret',
    enabled: true,
    triggers: ['commit_create', 'commit_update'],
    ...overrides
  } as Webhook)

const buildDispatch = (webhooks: Webhook[]) => {
  const sent: { webhookId: string; payload: Record<string, unknown> }[] = []
  const askedStreams: unknown[] = []
  const dispatch = dispatchStreamEventFactory({
    getServerInfo: (async () => ({
      id: 0,
      name: 'Server'
    })) as unknown as DispatchDeps['getServerInfo'],
    getStream: (async (params: unknown) => {
      askedStreams.push(params)
      return { id: 'project', name: 'Bridge' }
    }) as DispatchDeps['getStream'],
    getUser: (async () => ({
      id: 'user',
      name: 'Ada',
      email: 'ada@example.org',
      passwordDigest: 'digest'
    })) as unknown as DispatchDeps['getUser'],
    getStreamWebhooks: (async () => webhooks) as DispatchDeps['getStreamWebhooks'],
    createWebhookEvent: (async (event: { webhookId: string; payload: string }) => {
      sent.push({ webhookId: event.webhookId, payload: JSON.parse(event.payload) })
      return 'event'
    }) as unknown as DispatchDeps['createWebhookEvent']
  })
  return { dispatch, sent, askedStreams }
}

describe('Services of webhooks @webhooks', () => {
  it('tell the receiver the names of its triggers, and not the secret', async () => {
    const { dispatch, sent } = buildDispatch([buildWebhook()])

    await dispatch({
      streamId: 'project',
      event: 'commit_create',
      eventPayload: {}
    })

    expect(sent.map((e) => e.payload.webhook)).to.deep.equal([
      {
        id: 'hook',
        streamId: 'project',
        url: 'https://receiver.example',
        description: 'news',
        enabled: true,
        triggers: ['commit_create', 'commit_update']
      }
    ])
  })

  it('send news only to webhooks that are on and that ask for it', async () => {
    const { dispatch, sent } = buildDispatch([
      buildWebhook({ id: 'off', enabled: false }),
      buildWebhook({ id: 'other', triggers: ['stream_update'] }),
      buildWebhook({ id: 'asks' })
    ])

    await dispatch({
      streamId: 'project',
      event: 'commit_create',
      eventPayload: {}
    })

    expect(sent.map((e) => e.webhookId)).to.deep.equal(['asks'])
  })

  it('add the project and the user, without the address and the password', async () => {
    const { dispatch, sent, askedStreams } = buildDispatch([buildWebhook()])

    await dispatch({
      streamId: 'project',
      event: 'commit_create',
      eventPayload: { streamId: 'project', userId: 'user' }
    })

    expect(askedStreams).to.deep.equal([{ streamId: 'project', userId: 'user' }])
    expect(sent[0].payload.stream).to.deep.equal({ id: 'project', name: 'Bridge' })
    expect(sent[0].payload.user).to.deep.equal({ id: 'user', name: 'Ada' })
    expect(sent[0].payload.server).to.not.have.property('id')
  })

  it('add the project when nobody is named', async () => {
    const { dispatch, sent, askedStreams } = buildDispatch([buildWebhook()])

    await dispatch({
      streamId: 'project',
      event: 'commit_create',
      eventPayload: { streamId: 'project', userId: null }
    })

    expect(askedStreams).to.deep.equal([{ streamId: 'project', userId: undefined }])
    expect(sent[0].payload).to.have.property('stream')
    expect(sent[0].payload).to.not.have.property('user')
  })

  it('store missing values of a new webhook as not set', async () => {
    let stored: unknown
    const create = createWebhookFactory({
      countWebhooksByStreamId: async () => 0,
      createWebhookConfig: (async (config: { id: string }) => {
        stored = { ...config, id: 'id' }
        return config.id
      }) as CreateDeps['createWebhookConfig']
    })

    await create({
      streamId: 'project',
      enabled: true,
      triggers: [],
      url: null,
      description: null,
      secret: null
    })

    expect(stored).to.deep.equal({
      id: 'id',
      streamId: 'project',
      url: undefined,
      description: undefined,
      secret: undefined,
      enabled: true,
      triggers: []
    })
  })
})
