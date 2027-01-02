import { once } from 'node:events'
import type { AddressInfo, Socket } from 'node:net'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'

type Mail = { from: string; to: string[]; content: string }

/**
 * A mail server that keeps what it gets. It offers no encryption
 */
export const startSmtpServer = async (
  options: Partial<{ login: { user: string; pass: string }; unknown: string[] }> = {}
) => {
  const { login, unknown = [] } = options
  const mails: Mail[] = []
  const sockets = new Set<Socket>()

  const server = createServer((socket) => {
    sockets.add(socket)
    const say = (line: string) => socket.write(`${line}\r\n`)
    let isLoggedIn = !login
    let mail: Mail = { from: '', to: [], content: '' }
    let isContent = false

    const addressIn = (line: string) => /<(.*)>/.exec(line)![1]
    const commands: Record<string, (line: string) => void> = {
      EHLO: () => say(login ? '250-hello\r\n250 AUTH PLAIN' : '250 hello'),
      AUTH: (line) => {
        const expected = `\0${login?.user}\0${login?.pass}`
        isLoggedIn = Buffer.from(line.split(' ')[2], 'base64').toString() === expected
        say(isLoggedIn ? '235 welcome' : '535 wrong login')
      },
      MAIL: (line) => {
        if (!isLoggedIn) return say('530 login first')
        mail = { from: addressIn(line), to: [], content: '' }
        say('250 ok')
      },
      RCPT: (line) => {
        const address = addressIn(line)
        if (unknown.includes(address)) return say('550 nobody here')
        mail.to.push(address)
        say('250 ok')
      },
      DATA: () => {
        isContent = true
        say('354 go ahead')
      },
      RSET: () => say('250 ok'),
      QUIT: () => socket.end('221 bye\r\n')
    }

    createInterface({ input: socket }).on('line', (line) => {
      if (!isContent) {
        const command = commands[line.split(' ')[0]]
        return command ? command(line) : say('502 what?')
      }
      if (line !== '.') return (mail.content += `${line}\n`)
      isContent = false
      mails.push(mail)
      say('250 ok')
    })
    socket.on('error', () => {})
    say('220 hello')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')

  return {
    mails,
    port: (server.address() as AddressInfo).port,
    stop: () => {
      server.close()
      sockets.forEach((socket) => socket.destroy())
    }
  }
}
