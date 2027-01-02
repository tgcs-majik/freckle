/**
 * Splits the address of something on a server into the server and the parts of the path
 * that the pattern is looking for
 */
export const parseServerUrl = (address: string, path: RegExp) => {
  if (!URL.canParse(address)) return undefined
  const { origin, pathname } = new URL(address)
  const parts = path.exec(pathname)
  return parts ? { origin, ids: parts.slice(1) } : undefined
}
