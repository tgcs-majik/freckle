import { initializeEmailTransport } from '@/modules/emails/clients/transportBuilder'
import { SentEmailDeliveryStatus } from '@/modules/emails/domain/consts'
import { EmailsEvents } from '@/modules/emails/domain/events'
import { EmailTransportInitializationError } from '@/modules/emails/errors'
import { sendEmail } from '@/modules/emails/services/sending'
import { startSmtpServer } from '@/modules/emails/tests/helpers/smtpServer'
import { getEventBus } from '@/modules/shared/services/eventBus'
import { testLogger as logger } from '@/observability/logging'
import { expectToThrow } from '@/test/assertionHelper'
import { expect } from 'chai'

describe('Sending emails with a mail server @emails', () => {
  const env = { ...process.env }
  const mail = {
    to: 'ada@example.org',
    subject: 'Hello',
    text: 'Hi Ada',
    html: '<b>Hi</b>'
  }
  let server: Awaited<ReturnType<typeof startSmtpServer>>

  const connect = async (
    options: Parameters<typeof startSmtpServer>[0] = {},
    settings: NodeJS.ProcessEnv = {}
  ) => {
    server = await startSmtpServer(options)
    Object.assign(process.env, {
      EMAIL_HOST: '127.0.0.1',
      EMAIL_PORT: `${server.port}`,
      EMAIL_FROM: 'speckle@example.org',
      EMAIL_USERNAME: '',
      EMAIL_PASSWORD: '',
      EMAIL_REQUIRE_TLS: 'false',
      EMAIL_SECURE: 'false',
      ...settings
    })
    await initializeEmailTransport({ logger })
  }

  /** Sends an email, and returns what the server tells about it */
  const send = async (to: string | string[] = mail.to) => {
    const reports: { deliveryStatus: string; deliverErrorMessages?: string[] }[] = []
    const quit = getEventBus().listen(EmailsEvents.Sent, ({ payload }) => {
      const { deliveryStatus, deliverErrorMessages } = payload
      reports.push({ deliveryStatus, deliverErrorMessages })
    })
    const isSent = await sendEmail({ ...mail, to })
    quit()
    return { isSent, reports }
  }

  afterEach(() => {
    server.stop()
    process.env = { ...env }
  })

  after(async () => {
    await initializeEmailTransport({ logger, isSandboxMode: true })
  })

  it('needs no login if the server asks for none', async () => {
    await connect()
    expect(await send()).to.deep.equal({
      isSent: true,
      reports: [
        {
          deliveryStatus: SentEmailDeliveryStatus.SENT,
          deliverErrorMessages: undefined
        }
      ]
    })
    expect(server.mails).to.have.length(1)
    const { from, to, content } = server.mails[0]
    expect(from).to.equal('speckle@example.org')
    expect(to).to.deep.equal([mail.to])
    expect(content).to.include('From: Speckle <speckle@example.org>')
    expect(content).to.include('Subject: Hello')
    expect(content).to.include('Hi Ada')
    expect(content).to.include('<b>Hi</b>')
  })

  it('uses the login of the settings', async () => {
    const login = { user: 'speckle', pass: 'secret' }
    await connect({ login }, { EMAIL_USERNAME: login.user, EMAIL_PASSWORD: login.pass })
    expect((await send()).isSent).to.be.true
    expect(server.mails).to.have.length(1)
  })

  it('tells who did not get the email', async () => {
    await connect({ unknown: ['bob@example.org'] })
    const { isSent, reports } = await send([mail.to, 'bob@example.org'])
    expect(isSent).to.be.true
    expect(reports).to.have.length(1)
    expect(reports[0].deliveryStatus).to.equal(SentEmailDeliveryStatus.FAILED)
    expect(reports[0].deliverErrorMessages).to.have.length(1)
    expect(reports[0].deliverErrorMessages![0]).to.include('550 nobody here')
    expect(server.mails[0].to).to.deep.equal([mail.to])

    expect(await send('bob@example.org')).to.deep.equal({ isSent: false, reports: [] })
  })

  it('goes on when the server is gone', async () => {
    await connect()
    server.stop()
    expect(await send()).to.deep.equal({ isSent: false, reports: [] })
  })

  const login = { user: 'speckle', pass: 'secret' }
  const mistakes = [
    {
      mistake: 'the login is wrong',
      options: { login },
      settings: { EMAIL_USERNAME: login.user, EMAIL_PASSWORD: 'another' },
      reason: '535 wrong login'
    },
    {
      mistake: 'the server offers no encryption',
      settings: { EMAIL_REQUIRE_TLS: 'true' },
      reason: 'STARTTLS'
    },
    {
      mistake: 'the settings ask for two kinds of encryption',
      settings: { EMAIL_REQUIRE_TLS: 'true', EMAIL_SECURE: 'true' },
      reason: 'cannot both be true'
    }
  ]
  mistakes.forEach(({ mistake, options, settings, reason }) =>
    it(`does not start if ${mistake}`, async () => {
      const e = await expectToThrow(async () => await connect(options, settings))
      expect(e).to.be.instanceOf(EmailTransportInitializationError)
      expect(e.message).to.include(reason)
    })
  )
})
