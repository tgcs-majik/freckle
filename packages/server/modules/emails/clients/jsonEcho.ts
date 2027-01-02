import { createTransport } from 'nodemailer'
import type { EmailTransport } from '@/modules/emails/domain/types'
import type { Logger } from '@/observability/logging'
import { EmailTransportInitializationError } from '@/modules/emails/errors'
import { SentEmailDeliveryStatus } from '@/modules/emails/domain/consts'

const createJsonEchoTransporter = () => {
  const newTransport = createTransport({ jsonTransport: true })
  const wrappedTransporter: EmailTransport = {
    sendMail: async (options) => {
      const { messageId } = await newTransport.sendMail(options)

      // It only writes JSON, and does not tell who accepted or refused the email
      return { messageId, status: SentEmailDeliveryStatus.SENT }
    }
  }

  return wrappedTransporter
}

export async function initializeJSONEchoTransporter(deps: {
  isSandboxMode: boolean
  logger: Logger
}): Promise<EmailTransport | undefined> {
  let newTransporter = undefined

  newTransporter = createJsonEchoTransporter()
  if (!newTransporter) {
    const message =
      '📧 In testing or email sandbox mode a mock email provider is enabled but transport has not initialized correctly.'
    deps.logger.error(message)
    throw new EmailTransportInitializationError(message)
  }

  return newTransporter
}
