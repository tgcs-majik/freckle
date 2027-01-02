import { testApolloSubscriptionServer } from '@/test/graphqlHelper'
import { beforeEachContext, initializeTestServer } from '@/test/hooks'
import {
  buildBasicTestUser,
  createAuthTokenForUser,
  createTestUser
} from '@/test/authHelper'
import { expect } from 'chai'
import { setTimeout as sleep } from 'node:timers/promises'
import prometheusClient from 'prom-client'
import { SubscriptionClient } from 'subscriptions-transport-ws'
import ws from 'ws'

describe('Connections for news @core', () => {
  let address: string
  let userId: string
  let token: string

  before(async () => {
    const { wsAddress } = await initializeTestServer(await beforeEachContext())
    address = `${wsAddress}/graphql`
    userId = (await createTestUser(buildBasicTestUser())).id
    token = await createAuthTokenForUser(userId)
  })

  const connectedClients = async () => {
    const metric = prometheusClient.register.getSingleMetric(
      'speckle_server_apollo_clients'
    )!
    return (await metric.get()).values[0].value
  }

  /** Connects with these parameters, and tells what the server thinks about it */
  const connect = async (connectionParams: Record<string, unknown>) => {
    let client: SubscriptionClient
    const answer = await new Promise<string>((resolve) => {
      client = new SubscriptionClient(
        address,
        {
          connectionParams,
          connectionCallback: (error) =>
            resolve(
              error ? (error as unknown as { message: string }).message : 'connected'
            )
        },
        ws
      )
    })
    const close = async () => {
      const before = await connectedClients()
      client.close()
      while ((await connectedClients()) === before) await sleep(5)
    }
    return { answer, close }
  }

  const named = (name: string, value: string) => ({ [name]: value })

  it('are possible with a token, wherever clients put it', async () => {
    const value = `Bearer ${token}`
    for (const params of [
      named('Authorization', value),
      named('authorization', value),
      { headers: named('Authorization', value) },
      { Authorization: '', headers: named('authorization', value) }
    ]) {
      const { answer, close } = await connect(params)
      await close()
      expect(answer).to.equal('connected')
    }
  })

  it('need a token', async () => {
    for (const params of [
      {},
      { headers: {} },
      { Authorization: '' },
      { Authorization: 'Bearer' }
    ]) {
      const { answer, close } = await connect(params)
      await close()
      expect(answer).to.equal('You need a token to subscribe')
    }
  })

  it('are counted while they last', async () => {
    const before = await connectedClients()

    const { close } = await connect({ Authorization: `Bearer ${token}` })
    expect(await connectedClients()).to.equal(before + 1)

    await close()
    expect(await connectedClients()).to.equal(before)
  })

  it('end once, also in tests without a network', async () => {
    const before = await connectedClients()
    const server = await testApolloSubscriptionServer()
    const client = await server.buildClient({ authUserId: userId })
    await client.waitForReadiness()
    expect(await connectedClients()).to.equal(before + 1)

    client.quit()
    await sleep(100)
    expect(await connectedClients()).to.equal(before)
    server.quit()
  })
})
