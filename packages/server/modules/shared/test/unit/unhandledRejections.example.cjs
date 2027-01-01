// Not a test of the server: unhandledRejections.spec.ts runs this to see that it fails
/* global it */
it('forgets to wait', async () => {
  Promise.reject(new Error('nobody waits for this'))
  await new Promise(setImmediate)
})
