import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'
import { appRoot, packageRoot } from './root.js'

/**
 * Must be invoked through --import when running the node app to set up the following:
 * - Custom path aliases for imports
 * - Extensionless imports
 * - Directory imports like in CJS
 */

/**
 * PATH ALIAS DEFINITIONS
 */
const aliases = {
  '@/': appRoot + '/',
  '#/': packageRoot + '/'
}

/**
 * EXTENSIONS TO EVALUATE FOR EXTENSIONLESS IMPORTS
 */
const extensions = ['.ts', '.js', '.mjs', '.cjs', '.json']

// Custom path resolver
function resolveAlias(specifier) {
  for (const [alias, target] of Object.entries(aliases)) {
    if (specifier.startsWith(alias)) {
      const relativePath = specifier.replace(alias, target)
      return pathToFileURL(path.resolve(relativePath)).href
    }
  }
  return null // No alias found, fall back to default resolution
}

/**
 * Adjust global ESM resolution logic to allow for path/package aliases, dir imports and extensionless imports
 */
function resolve(specifier, _context, nextResolve) {
  // Resolve alias
  const aliasResolved = resolveAlias(specifier)
  specifier = aliasResolved || specifier

  // Try to resolve as is
  let throwableError = undefined
  try {
    return nextResolve(specifier)
  } catch (e) {
    throwableError = e
  }

  const isDirImport = throwableError.code === 'ERR_UNSUPPORTED_DIR_IMPORT'

  // Didn't work, try with extensions
  for (const ext of extensions) {
    try {
      return nextResolve(specifier + ext)
    } catch (e) {
      if (!throwableError) {
        throwableError = e
      }
    }
  }

  // If it was a dir import also, try that with extensions
  specifier = isDirImport ? path.join(specifier, 'index') : specifier
  for (const ext of extensions) {
    try {
      return nextResolve(specifier + ext)
    } catch (e) {
      if (!throwableError) {
        throwableError = e
      }
    }
  }

  throw throwableError
}

// Register the module hooks
registerHooks({ resolve })
