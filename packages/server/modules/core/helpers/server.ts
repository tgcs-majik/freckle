import { getServerOrigin } from '@/modules/shared/helpers/envHelper'
import type { Request } from 'express'
import type { IncomingMessage } from 'http'
import { get } from 'lodash-es'

export const getRequestPath = (req: IncomingMessage | Request) => {
  const maybeUrl = get(req, 'originalUrl') || get(req, 'url') || ('' as string)
  const url = new URL(maybeUrl, getServerOrigin())
  const path = url.pathname
  if (!path || !path.length) return null
  if (path === '/') return null

  return path
}

export const getRequestParameters = (req: IncomingMessage | Request) => {
  const maybeUrl = get(req, 'originalUrl') || get(req, 'url') || ''
  const { searchParams } = new URL(maybeUrl, getServerOrigin())

  // A parameter that is given more than once becomes an array of its values
  const parameters: Record<string, string | string[]> = {}
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key)
    parameters[key] = values.length > 1 ? values : values[0]
  }
  return parameters
}
