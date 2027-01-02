import { afterEach, describe, expect, it, vi } from 'vitest'
import { toClef, toClefLogLevel } from './pinoClef.js'

describe('toClefLogLevel', () => {
  it.each([
    { number: 10, name: 'Verbose' },
    { number: 20, name: 'Debug' },
    { number: 30, name: 'Information' },
    { number: 40, name: 'Warning' },
    { number: 50, name: 'Error' },
    { number: 60, name: 'Fatal' },
    { number: 35, name: 'Information' }
  ])('calls level $number $name', ({ number, name }) => {
    expect(toClefLogLevel(number)).toEqual({ '@l': name })
  })
})

describe('toClef', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('takes the time of the message, or the time it is now', () => {
    vi.useFakeTimers({ now: new Date('2027-01-02T03:04:05Z') })
    expect(toClef({})).toEqual({ '@t': '2027-01-02T03:04:05.000Z' })
    expect(toClef({ time: 0 })['@t']).toBe('2027-01-02T03:04:05.000Z')
    expect(toClef({ time: 1000 })['@t']).toBe('1970-01-01T00:00:01.000Z')
  })

  it('writes the level if it knows it', () => {
    expect(toClef({ level: 50 })).toMatchObject({ '@l': 'Error' })
    expect(toClef({ level: 55 })).not.toHaveProperty('@l')
  })

  it.each(['err', 'error'])('writes the trace of %s as text', (key) => {
    const error = new Error('broken')
    expect(toClef({ [key]: error })).toMatchObject({ '@x': error.stack })
  })
})
