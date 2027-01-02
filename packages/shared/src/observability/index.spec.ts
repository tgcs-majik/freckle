import inspector from 'node:inspector'
import { pino } from 'pino'
import type { LoggerOptions } from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { extendLoggerComponent, simpleRpmCounter } from './index.js'

/** The module keeps one logger and reads its settings once, so load it again each time */
const load = async (settings: {
  LOG_FILTER?: string
  ALLOW_PRETTY_DEBUGGER?: string
}) => {
  vi.resetModules()
  vi.stubEnv('LOG_FILTER', settings.LOG_FILTER)
  vi.stubEnv('ALLOW_PRETTY_DEBUGGER', settings.ALLOW_PRETTY_DEBUGGER)
  return await import('./index.js')
}

const anyText = expect.any(String) as string

/** Catches what pino writes to its output */
const captureOutput = (logger: pino.Logger) => {
  const lines: Record<string, unknown>[] = []
  const stream = (logger as unknown as Record<symbol, { write: (s: string) => void }>)[
    pino.symbols.streamSym
  ]
  vi.spyOn(stream, 'write').mockImplementation((line) => {
    lines.push(JSON.parse(line) as Record<string, unknown>)
  })
  return lines
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.doUnmock('pino')
})

describe('getLogger', () => {
  it('writes the format that Seq reads', async () => {
    const { getLogger } = await load({})
    const logger = getLogger('debug', false, () => ({ mixedIn: true }))
    const lines = captureOutput(logger)

    logger.warn({ user: 'me' }, 'Hello {user}')
    logger.debug('a detail')
    logger.trace('too much')

    expect(lines).toEqual([
      {
        '@l': 'Warning',
        '@t': anyText,
        '@mt': 'Hello {user}',
        user: 'me',
        mixedIn: true
      },
      { '@l': 'Debug', '@t': anyText, '@mt': 'a detail', mixedIn: true }
    ])
  })

  it('makes one logger, for everybody', async () => {
    const { getLogger } = await load({})
    const logger = getLogger('warn')
    expect(getLogger('debug')).toBe(logger)
    expect(logger.level).toBe('warn')
  })

  it('logs from "info" on if nothing else is asked for', async () => {
    const { getLogger } = await load({})
    expect(getLogger().level).toBe('info')
  })

  it('writes only the components in the filter', async () => {
    const { getLogger } = await load({ LOG_FILTER: 'wanted,,also-wanted' })
    const logger = getLogger()
    const lines = captureOutput(logger)

    logger.info('from nowhere')
    logger.child({ component: 'wanted' }).info('first')
    logger.child({ component: 'unwanted' }).info('second')
    logger.child({ component: 'also-wanted' }).info('third')

    expect(lines.map((line) => line['@mt'])).toEqual(['first', 'third'])
  })

  describe('made for people', () => {
    const optionsFor = async (
      settings: { ALLOW_PRETTY_DEBUGGER?: string },
      pretty = true
    ) => {
      const fakePino = Object.assign(
        vi.fn<(options: LoggerOptions) => pino.Logger>(() => pino({ enabled: false })),
        { stdTimeFunctions: pino.stdTimeFunctions }
      )
      vi.doMock('pino', () => ({ pino: fakePino }))
      const { getLogger } = await load(settings)
      getLogger('info', pretty)
      return fakePino.mock.calls[0][0]
    }

    it('keeps the names that pino-pretty knows', async () => {
      const options = await optionsFor({})
      expect(options).toMatchObject({
        messageKey: 'msg',
        timestamp: pino.stdTimeFunctions.isoTime,
        transport: { target: '@speckle/shared/pinoPrettyTransport.cjs' }
      })
      expect(options.formatters?.level?.('warn', 40)).toEqual({ level: 'warn' })
      expect(options.formatters?.log?.({ a: 1 })).toEqual({ a: 1 })
    })

    it('is only for those who ask for it', async () => {
      expect((await optionsFor({}, false)).transport).toBeUndefined()
    })

    // pino-pretty can hang in the debugger
    it.each([
      { ALLOW_PRETTY_DEBUGGER: undefined, pretty: false },
      { ALLOW_PRETTY_DEBUGGER: 'true', pretty: true }
    ])(
      'in the debugger is $pretty if ALLOW_PRETTY_DEBUGGER is $ALLOW_PRETTY_DEBUGGER',
      async ({ pretty, ...settings }) => {
        vi.spyOn(inspector, 'url').mockReturnValue('ws://127.0.0.1:9229/id')
        expect(!!(await optionsFor(settings)).transport).toBe(pretty)
      }
    )
  })
})

describe('extendLoggerComponent', () => {
  it('adds to the name of the component, and keeps the rest', () => {
    const logger = pino({ enabled: false }).child({ component: 'core', requestId: '1' })
    expect(extendLoggerComponent(logger, 'db', 'users').bindings()).toMatchObject({
      component: 'core/db/users',
      requestId: '1'
    })
  })

  it('names a logger without a component', () => {
    const logger = pino({ enabled: false })
    expect(extendLoggerComponent(logger, 'db').bindings().component).toBe('db')
  })
})

describe('simpleRpmCounter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('counts, and starts again after a minute', () => {
    const counter = simpleRpmCounter()
    expect(counter.get()).toBe(0)
    expect(counter.hit()).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(counter.hit()).toBe(2)
    expect(counter.get()).toBe(2)
    vi.advanceTimersByTime(1)
    expect(counter.get()).toBe(0)
    expect(counter.hit()).toBe(1)
  })
})
