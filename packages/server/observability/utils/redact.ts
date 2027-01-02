import { isObjectLike, isString, mapValues } from 'lodash-es'

const emailKeys = ['email', 'emailaddress', 'email_address', 'emails']

/**
 * For logs: the same variables without email addresses, and with only the start of pictures
 */
export const redactSensitiveVariables = (variables: unknown): unknown => {
  if (isString(variables) && variables.startsWith('data:image/')) {
    return `${variables.substring(0, 40)}...[truncated image data. Original length: ${
      variables.length
    }]`
  }
  if (Array.isArray(variables)) return variables.map(redactSensitiveVariables)
  if (!isObjectLike(variables)) return variables

  return mapValues(variables as Record<string, unknown>, (value, key) =>
    value && emailKeys.includes(key.toLowerCase())
      ? '[REDACTED]'
      : redactSensitiveVariables(value)
  )
}
