import cryptoRandomString from 'crypto-random-string'

export function createRandomString(length?: number) {
  return cryptoRandomString({ length: length ?? 10 })
}

/**
 * A loader that finds something the first times it is asked, and nothing after that:
 * somebody deleted it between two checks
 */
export const goneAfter = <T>(times: number, load: () => Promise<T>) => {
  let asked = 0
  return async () => (asked++ < times ? await load() : null)
}
