// Need to init env vars for accurate FF reading
const dotenv = require('dotenv')
dotenv.config({ path: `./.env.test` })
dotenv.config({ path: `./.env` })

// Resolve FF values for ignore patterns
const Environment = require('@speckle/shared/environment')
const featureFlags = Environment.getFeatureFlags()
const ignore = [
  ...(!featureFlags.FF_AUTOMATE_MODULE_ENABLED ? ['modules/automate/**/*'] : [])
]

/** @type {import("mocha").MochaOptions} */
const config = {
  spec: [
    'healthchecks/**/*.spec.ts',
    'modules/**/*.spec.ts',
    'observability/**/*.spec.ts'
  ],
  require: ['test/unhandledRejections.ts', 'test/hooks.ts'],
  ...(ignore.length ? { ignore } : {}),
  slow: 0,
  timeout: '150000',
  exit: true
}

module.exports = config
