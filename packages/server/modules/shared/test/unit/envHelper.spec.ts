import * as env from '@/modules/shared/helpers/envHelper'
import { MisconfiguredEnvironmentError } from '@/modules/shared/errors'
import { expect } from 'chai'

describe('Settings of the server @shared', () => {
  /** What this tells when only these variables are set. Undefined is not set */
  const ask = <T>(question: () => T, variables: Record<string, string> = {}) => {
    const before = process.env
    process.env = { ...variables }
    try {
      return question()
    } finally {
      process.env = before
    }
  }

  it('have usual values', () => {
    const usual: [() => unknown, unknown][] = [
      [env.getServerVersion, 'dev'],
      [env.getFileSizeLimitMB, 100],
      [env.getFileImportTimeLimitMinutes, 30],
      [env.getMaximumRequestBodySizeMB, 100],
      [env.getMaximumObjectSizeMB, 100],
      [env.maximumObjectUploadFileSizeMb, 100],
      [env.getMaximumProjectModelsPerPage, 500],
      [env.getPort, 3000],
      [env.getBindAddress, '127.0.0.1'],
      [env.getS3Region, 'us-east-1'],
      [env.getEmailHost, '127.0.0.1'],
      [env.getEmailPort, 587],
      [env.getEmailUsername, ''],
      [env.getEmailPassword, ''],
      [env.isEmailEnabled, false],
      [env.isSSLEmailEnabled, false],
      [env.isTLSEmailRequired, true],
      [env.emailVerificationTimeoutMinutes, 5],
      [env.isFileUploadsEnabled, true],
      [env.isRateLimiterEnabled, true],
      [env.disablePreviews, false],
      [env.adminOverrideEnabled, false],
      [env.getFileImporterQueuePostgresUrl, null],
      [env.getAzureAdIssuer, undefined],
      [env.getAzureAdClientSecret, undefined],
      [env.knexAsyncStackTracesEnabled, undefined],
      [env.getServerMovedFrom, null],
      [env.getOnboardingStreamUrl, null],
      [env.getOnboardingStreamCacheBustNumber, 1],
      [env.getPreviewServiceRetryPeriodMinutes, 1],
      [env.getPreviewServiceMaxQueueBackpressure, 1]
    ]
    for (const [question, answer] of usual)
      expect(ask(question), question.name).to.equal(answer)
  })

  it('can be switched on and off', () => {
    const isOn = (COMPRESSION: string) => ask(env.isCompressionEnabled, { COMPRESSION })
    expect(['1', 'true', '0', 'false', '', 'yes'].map(isOn)).to.deep.equal([
      true,
      true,
      false,
      false,
      false,
      false
    ])
    const DISABLE_FILE_UPLOADS = 'true'
    expect(ask(env.isFileUploadsEnabled, { DISABLE_FILE_UPLOADS })).to.be.false
    const KNEX_ASYNC_STACK_TRACES_ENABLED = 'false'
    expect(ask(env.knexAsyncStackTracesEnabled, { KNEX_ASYNC_STACK_TRACES_ENABLED })).to
      .be.false
  })

  it('are missed when the server cannot do without', () => {
    const needed: [() => unknown, string][] = [
      [env.getRedisUrl, 'REDIS_URL'],
      [env.getSessionSecret, 'SESSION_SECRET'],
      [env.getFrontendOrigin, 'FRONTEND_ORIGIN'],
      [env.getServerOrigin, 'CANONICAL_URL']
    ]
    for (const [question, name] of needed)
      for (const variables of [{}, { [name]: '' }])
        expect(() => ask(question, variables))
          .to.throw(MisconfiguredEnvironmentError)
          .with.property('message')
          .that.includes(name)
    expect(ask(env.getSessionSecret, { SESSION_SECRET: 'secret' })).to.equal('secret')
  })

  it('have addresses', () => {
    const CANONICAL_URL = 'https://a.example:3000/'
    expect(ask(env.getServerOrigin, { CANONICAL_URL })).to.equal(
      'https://a.example:3000'
    )
    expect(ask(env.isSSLServer, { CANONICAL_URL })).to.be.true
    expect(ask(env.isSSLServer, { CANONICAL_URL: 'http://a.example' })).to.be.false
    expect(() => ask(env.getServerOrigin, { CANONICAL_URL: 'a.example' })).to.throw(
      MisconfiguredEnvironmentError,
      'CANONICAL_URL has to be a valid URL'
    )
    const FRONTEND_ORIGIN = 'https://a.example//'
    expect(ask(env.getFrontendOrigin, { FRONTEND_ORIGIN })).to.equal(
      'https://a.example'
    )
  })

  it('name the first project of new users', () => {
    const url = (ONBOARDING_STREAM_URL: string) =>
      ask(env.getOnboardingStreamUrl, { ONBOARDING_STREAM_URL })
    expect(url('https://a.example/projects/b')).to.equal('https://a.example/projects/b')
    expect(url('projects/b')).to.be.null

    const version = (ONBOARDING_STREAM_CACHE_BUST_NUMBER: string) =>
      ask(env.getOnboardingStreamCacheBustNumber, {
        ONBOARDING_STREAM_CACHE_BUST_NUMBER
      })
    expect(version('7')).to.equal(7)
    expect(version('new')).to.equal(1)
  })

  it('have limits for the queue of the previews', () => {
    const period = (PREVIEW_SERVICE_RETRY_PERIOD_MINUTES: string) => () =>
      ask(env.getPreviewServiceRetryPeriodMinutes, {
        PREVIEW_SERVICE_RETRY_PERIOD_MINUTES
      })
    expect(period('60')()).to.equal(60)
    for (const wrong of ['0', '61'])
      expect(period(wrong)).to.throw(MisconfiguredEnvironmentError, `got ${wrong}`)

    const PREVIEW_SERVICE_MAX_QUEUE_BACKPRESSURE = '0'
    expect(() =>
      ask(env.getPreviewServiceMaxQueueBackpressure, {
        PREVIEW_SERVICE_MAX_QUEUE_BACKPRESSURE
      })
    ).to.throw(MisconfiguredEnvironmentError, 'got 0')
  })

  it('delay answers only in development', () => {
    const DELAY_GQL_RESPONSES_BY = '10'
    const delay = (NODE_ENV: string) =>
      ask(env.delayGraphqlResponsesBy, { NODE_ENV, DELAY_GQL_RESPONSES_BY })
    expect(delay('development')).to.equal(10)
    expect(delay('production')).to.equal(0)
    expect(ask(env.delayGraphqlResponsesBy, { NODE_ENV: 'development' })).to.equal(0)
  })

  it('know where the server runs', () => {
    const where = (NODE_ENV: string) =>
      ask(
        () => [env.isDevEnv(), env.isTestEnv(), env.isDevOrTestEnv(), env.isProdEnv()],
        {
          NODE_ENV
        }
      )
    expect(where('development')).to.deep.equal([true, false, true, false])
    expect(where('test')).to.deep.equal([false, true, true, false])
    expect(where('production')).to.deep.equal([false, false, false, true])
  })
})
