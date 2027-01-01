/**
 * An unhandled rejection stops the real server, but Mocha ignores it. Throwing it here makes
 * it an uncaught exception, which Mocha counts as a failure.
 */
process.on('unhandledRejection', (reason) => {
  throw reason
})
