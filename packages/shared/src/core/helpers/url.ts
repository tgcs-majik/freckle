/**
 * Similar to URL, except without the requirement of having a valid origin/baseUrl
 */
export class RelativeURL extends URL {
  static #fakeOrigin = 'http://fakeorigin.com'

  constructor(url: string) {
    super(url, RelativeURL.#fakeOrigin)
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get host(): string {
    throw new Error('host is not supported in a relative URL')
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get hostname(): string {
    throw new Error('hostname is not supported in a relative URL')
  }

  get href(): string {
    return this.pathname + this.search + this.hash
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get origin(): string {
    throw new Error('origin is not supported in a relative URL')
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get password(): string {
    throw new Error('password is not supported in a relative URL')
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get protocol(): string {
    throw new Error('protocol is not supported in a relative URL')
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get port(): string {
    throw new Error('port is not supported in a relative URL')
  }

  /**
   * @deprecated Not supported in relative URL
   */
  get username(): string {
    throw new Error('username is not supported in a relative URL')
  }

  get path(): string {
    return this.pathname
  }

  get pathOnly(): string {
    return this.pathname
  }

  get fullPath(): string {
    return this.href
  }

  toJSON(): string {
    return this.href
  }

  toString(): string {
    return this.href
  }

  static canParse(url: string | URL): boolean {
    return URL.canParse(url, RelativeURL.#fakeOrigin)
  }

  static parse(url: string | URL): RelativeURL | null {
    if (!RelativeURL.canParse(url)) return null
    return new RelativeURL(url.toString())
  }
}

// url.parse() read no more parameters than this, which keeps a log line of them small
const maxQueryParameters = 1000

/**
 * The query parameters of a request target such as `/path?a=1&a=2&b=3`. A parameter that is
 * given more than once becomes an array of its values.
 *
 * It never throws: only the text between the first `?` and a `#` is read, so the rest of the
 * target does not have to be a valid URL.
 */
export const parseQueryParameters = (requestTarget: string) => {
  const fragmentStart = requestTarget.indexOf('#')
  const target =
    fragmentStart < 0 ? requestTarget : requestTarget.slice(0, fragmentStart)
  const queryStart = target.indexOf('?')
  // URLSearchParams drops a leading `?`. The `&` keeps one that belongs to the first name.
  const query = queryStart < 0 ? '' : `&${target.slice(queryStart + 1)}`

  // No prototype, so that a parameter called `__proto__` is kept like any other
  const parameters = Object.create(null) as Record<string, string | string[]>
  let read = 0
  for (const [name, value] of new URLSearchParams(query)) {
    if (++read > maxQueryParameters) break

    const earlier = parameters[name]
    if (earlier === undefined) parameters[name] = value
    else if (Array.isArray(earlier)) earlier.push(value)
    else parameters[name] = [earlier, value]
  }
  return parameters
}
