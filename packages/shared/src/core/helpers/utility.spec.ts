import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest'
import {
  buildManualPromise,
  coerceUndefinedValuesToNull,
  firstDefinedValue,
  isArrayOf,
  isNonNullable,
  isNullOrUndefined,
  profile,
  profileSync,
  removeNullOrUndefinedKeys,
  retry,
  StringEnum,
  timeoutAt,
  TimeoutError,
  wait,
  waitForever,
  waitIntervalUntil,
  WaitIntervalUntilCanceledError,
  xor
} from './utility.js'

/** What has become of a promise so far */
const stateOf = async (promise: Promise<unknown>) =>
  await Promise.race([
    promise.then(
      () => 'resolved',
      () => 'rejected'
    ),
    // Comes after the handlers of a promise that is settled already
    Promise.resolve()
      .then(() => undefined)
      .then(() => 'pending')
  ])

describe('xor', () => {
  test('returns true if only one of the arguments is truthy', () => {
    expect(xor(true, false)).toBe(true)
    expect(xor(false, true)).toBe(true)
    expect(xor(true, true)).toBe(false)
    expect(xor(false, false)).toBe(false)
  })
})

describe('StringEnum', () => {
  const Colors = StringEnum(['RED', 'GREEN', 'BLUE'])

  test('creates an object with keys and values matching the input strings', () => {
    expect(Colors).toEqual({
      RED: 'RED',
      GREEN: 'GREEN',
      BLUE: 'BLUE'
    })
  })

  test('works with empty array', () => {
    const EmptyEnum = StringEnum([])
    expect(EmptyEnum).toEqual({})
    expect(Object.isFrozen(EmptyEnum)).toBe(true)
  })
})

describe('buildManualPromise', () => {
  it('resolves from outside', async () => {
    const { promise, resolve } = buildManualPromise<string>()
    expect(await stateOf(promise)).toBe('pending')

    resolve('done')
    await expect(promise).resolves.toBe('done')
  })

  it('rejects from outside', async () => {
    const { promise, reject } = buildManualPromise<string>()
    reject(new Error('no'))
    await expect(promise).rejects.toThrow('no')
  })
})

describe('the checks for a missing value', () => {
  it.each([
    { value: null, missing: true },
    { value: undefined, missing: true },
    { value: 0, missing: false },
    { value: '', missing: false },
    { value: false, missing: false }
  ])('isNullOrUndefined($value) is $missing', ({ value, missing }) => {
    expect(isNullOrUndefined(value)).toBe(missing)
  })

  it('isNonNullable also drops empty values', () => {
    expect([1, 0, 'a', '', null, undefined, false].filter(isNonNullable)).toEqual([
      1,
      'a'
    ])
  })

  it('firstDefinedValue keeps empty values', () => {
    expect(firstDefinedValue(undefined, null, 0, 1)).toBe(0)
    expect(firstDefinedValue(undefined, null)).toBeUndefined()
  })

  it('removeNullOrUndefinedKeys keeps empty values', () => {
    expect(
      removeNullOrUndefinedKeys({ a: null, b: undefined, c: 0, d: '', e: false })
    ).toStrictEqual({ c: 0, d: '', e: false })
  })

  it('coerceUndefinedValuesToNull changes nothing else', () => {
    expect(coerceUndefinedValuesToNull({ a: undefined, b: null, c: 0 })).toStrictEqual({
      a: null,
      b: null,
      c: 0
    })
  })
})

describe('isArrayOf', () => {
  const isNumber = (v: unknown): v is number => typeof v === 'number'

  it('looks at every item', () => {
    expect(isArrayOf([1, 2], isNumber)).toBe(true)
    expect(isArrayOf([1, 'a'], isNumber)).toBe(false)
    expect(isArrayOf([], isNumber)).toBe(true)
  })

  it('refuses what is not an array', () => {
    expect(isArrayOf({ length: 0 }, isNumber)).toBe(false)
  })
})

describe('with a clock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('wait() takes as long as asked', async () => {
    const waiting = wait(100)
    await vi.advanceTimersByTimeAsync(99)
    expect(await stateOf(waiting)).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(await stateOf(waiting)).toBe('resolved')
  })

  it('waitForever() does not end', async () => {
    const waiting = waitForever()
    await vi.advanceTimersByTimeAsync(1_000_000)
    expect(await stateOf(waiting)).toBe('pending')
  })

  it('timeoutAt() rejects at that time, with a message', async () => {
    const own = timeoutAt(100, 'too slow')
    const usual = timeoutAt(100)
    const results = Promise.allSettled([own, usual])

    await vi.advanceTimersByTimeAsync(99)
    expect(await stateOf(own)).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)

    expect(await results).toEqual([
      { status: 'rejected', reason: new TimeoutError('too slow') },
      { status: 'rejected', reason: new TimeoutError('timeoutAt() timed out') }
    ])
  })

  describe('waitIntervalUntil()', () => {
    it('looks again and again, until it is so', async () => {
      const isReady = vi.fn(() => isReady.mock.calls.length === 3)
      const waiting = waitIntervalUntil(10, isReady)

      await vi.advanceTimersByTimeAsync(29)
      expect(await stateOf(waiting)).toBe('pending')
      await vi.advanceTimersByTimeAsync(1)
      expect(await stateOf(waiting)).toBe('resolved')

      await vi.advanceTimersByTimeAsync(100)
      expect(isReady).toHaveBeenCalledTimes(3)
    })

    it('stops when it is cancelled', async () => {
      const isReady = vi.fn(() => false)
      const waiting = waitIntervalUntil(10, isReady)
      waiting.cancel()

      await expect(waiting).rejects.toBeInstanceOf(WaitIntervalUntilCanceledError)
      await vi.advanceTimersByTimeAsync(100)
      expect(isReady).not.toHaveBeenCalled()
    })
  })

  describe('retry()', () => {
    /** Fails so many times before it works */
    const worksAfter = (failures: number) => {
      const fn = vi.fn(() => {
        const attempt = fn.mock.calls.length
        if (attempt <= failures) throw new Error(`failure ${attempt}`)
        return `attempt ${attempt}`
      })
      return fn
    }

    it('tries again until it works', async () => {
      const fn = worksAfter(2)
      await expect(retry(fn, 3)).resolves.toBe('attempt 3')
    })

    it('throws the last error after the last attempt', async () => {
      const fn = worksAfter(5)
      await expect(retry(fn, 3)).rejects.toThrow('failure 3')
      expect(fn).toHaveBeenCalledTimes(3)
    })

    it('waits between the attempts, and not after the last', async () => {
      const fn = worksAfter(5)
      const trying = expect(retry(fn, 3, 100)).rejects.toThrow('failure 3')

      await vi.advanceTimersByTimeAsync(99)
      expect(fn).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(fn).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(100)
      expect(fn).toHaveBeenCalledTimes(3)
      expect(vi.getTimerCount()).toBe(0)
      await trying
    })

    it('lets the caller choose the time by attempt and error', async () => {
      const delay = vi.fn((attempt: number) => attempt * 100)
      const fn = worksAfter(2)
      const trying = retry(fn, 3, delay)

      await vi.advanceTimersByTimeAsync(100)
      expect(fn).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(199)
      expect(fn).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      await expect(trying).resolves.toBe('attempt 3')
      expect(delay.mock.calls).toEqual([
        [1, new Error('failure 1')],
        [2, new Error('failure 2')]
      ])
    })

    it('makes an error of anything else that is thrown', async () => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      const fails = () => Promise.reject('just a text')
      await expect(retry(fails, 1)).rejects.toBeInstanceOf(Error)
    })

    it('fails if it may not even try once', async () => {
      const fn = worksAfter(0)
      await expect(retry(fn, 0)).rejects.toThrow('Unexpected retry() failure')
      expect(fn).not.toHaveBeenCalled()
    })
  })

  describe('profile() and profileSync()', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('print the time and pass on the result', async () => {
      const log = vi.spyOn(console, 'log').mockReturnValue()
      const slow = () => {
        vi.advanceTimersByTime(20)
        return 'result'
      }

      expect(profileSync(slow, 'sync', { a: 1 })).toBe('result')
      expect(await profile(async () => slow(), 'async', { b: 2 })).toBe('result')
      expect(profileSync(slow)).toBe('result')
      expect(await profile(slow)).toBe('result')

      expect(log.mock.calls).toEqual([
        ['[sync] took 20ms', { a: 1 }],
        ['[async] took 20ms', { b: 2 }],
        ['[profile] took 20ms'],
        ['[profile] took 20ms']
      ])
    })
  })
})
