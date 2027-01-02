import { expect } from 'chai'
import { redactSensitiveVariables } from '@/observability/utils/redact'

describe('redact', () => {
  describe('filterSensitiveVariables', () => {
    it('should filter sensitive variables at root', () => {
      const variables = {
        email: 'exampleValue',
        emailaddress: 'exampleValue',
        // eslint-disable-next-line camelcase
        email_address: 'exampleValue',
        emails: 'exampleValue',
        notsensitive: 'exampleValue'
      }
      const result = redactSensitiveVariables(variables)
      expect(result).to.deep.equal({
        email: '[REDACTED]',
        emailaddress: '[REDACTED]',
        // eslint-disable-next-line camelcase
        email_address: '[REDACTED]',
        emails: '[REDACTED]',
        notsensitive: 'exampleValue'
      })
    })
    it('should filter nested sensitive variables', () => {
      const variables = {
        nest1: {
          email: 'exampleValue',
          emailaddress: 'exampleValue',
          // eslint-disable-next-line camelcase
          email_address: 'exampleValue',
          emails: 'exampleValue'
        }
      }
      const result = redactSensitiveVariables(variables)
      expect(result).to.deep.equal({
        nest1: {
          email: '[REDACTED]',
          emailaddress: '[REDACTED]',
          // eslint-disable-next-line camelcase
          email_address: '[REDACTED]',
          emails: '[REDACTED]'
        }
      })
    })
    it('should filter sensitive variables in tree structure', () => {
      const variables = {
        nest1: {
          nest2: {
            // eslint-disable-next-line camelcase
            email_address: 'exampleValue',
            emails: 'exampleValue',
            notsensitive: 'exampleValue'
          },
          nest3: {
            email: 'exampleValue',
            emailaddress: 'exampleValue'
          }
        }
      }
      const result = redactSensitiveVariables(variables)
      expect(result).to.deep.equal({
        nest1: {
          nest2: {
            // eslint-disable-next-line camelcase
            email_address: '[REDACTED]',
            emails: '[REDACTED]',
            notsensitive: 'exampleValue'
          },
          nest3: {
            email: '[REDACTED]',
            emailaddress: '[REDACTED]'
          }
        }
      })
    })
    it('should filter lists of sensitive variables', () => {
      const result = redactSensitiveVariables({
        emails: ['one@example.org', 'two@example.org'],
        input: [{ email: 'one@example.org', role: 'user' }, { email: null }]
      })
      expect(result).to.deep.equal({
        emails: '[REDACTED]',
        input: [{ email: '[REDACTED]', role: 'user' }, { email: null }]
      })
    })
    it('should keep only the start of a picture', () => {
      const picture = (type: string) => `data:image/${type};base64,${'A'.repeat(10000)}`
      const result = redactSensitiveVariables({
        avatar: picture('png'),
        pictures: [picture('jpeg')]
      }) as { avatar: string; pictures: string[] }

      for (const [text, type] of [
        [result.avatar, 'png'],
        [result.pictures[0], 'jpeg']
      ]) {
        expect(text).to.match(new RegExp(`^data:image/${type};base64,A`))
        expect(text).to.include(`Original length: ${picture(type).length}`)
        expect(text).to.have.length.below(150)
      }
    })
    it('should keep everything else as it is', () => {
      const variables = { count: 0, on: false, none: null, text: '', list: [1, 'two'] }
      expect(redactSensitiveVariables(variables)).to.deep.equal(variables)
      expect(redactSensitiveVariables(undefined)).to.be.undefined
    })
  })
})
