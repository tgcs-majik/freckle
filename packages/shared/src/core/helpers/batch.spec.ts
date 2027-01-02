import { describe, expect, it, vi } from 'vitest'
import { batchAsyncOperations } from './batch.js'
import { buildManualPromise, wait } from './utility.js'

const logger = vi.fn()

describe('batchAsyncOperations', () => {
  it('returns the results in the order of the parameters', async () => {
    const result = await batchAsyncOperations(
      'test',
      [3, 1, 2],
      async (n) => {
        await wait(n)
        return n * 10
      },
      { batchSize: 2, logger }
    )
    expect(result).toEqual([30, 10, 20])
  })

  it('starts a batch only after all of the one before', async () => {
    const operations = new Map<number, ReturnType<typeof buildManualPromise<void>>>()
    const running = batchAsyncOperations(
      'test',
      [1, 2, 3, 4, 5],
      (n) => {
        const operation = buildManualPromise<void>()
        operations.set(n, operation)
        return operation.promise
      },
      { batchSize: 2, logger }
    )
    const started = () => [...operations.keys()]

    await vi.waitFor(() => expect(started()).toEqual([1, 2]))
    operations.get(2)!.resolve()
    await wait(5)
    expect(started()).toEqual([1, 2])

    operations.get(1)!.resolve()
    await vi.waitFor(() => expect(started()).toEqual([1, 2, 3, 4]))
    operations.get(3)!.resolve()
    operations.get(4)!.resolve()
    await vi.waitFor(() => expect(started()).toEqual([1, 2, 3, 4, 5]))
    operations.get(5)!.resolve()
    await running
  })

  it('tries a failed operation again, and only that one', async () => {
    const attempts: Record<string, number> = { a: 0, b: 0 }
    const result = await batchAsyncOperations(
      'test',
      ['a', 'b'],
      async (name) => {
        attempts[name]++
        if (name === 'a' && attempts.a < 3) throw new Error('not yet')
        return name
      },
      { retryCount: 2, logger }
    )
    expect(result).toEqual(['a', 'b'])
    expect(attempts).toEqual({ a: 3, b: 1 })
  })

  it('fails after the last retry, and starts no other batch', async () => {
    const operation = vi.fn(async (n: number) => {
      throw new Error(`no ${n}`)
    })
    await expect(
      batchAsyncOperations('test', [1, 2], operation, {
        batchSize: 1,
        retryCount: 2,
        logger
      })
    ).rejects.toThrow('no 1')
    expect(operation.mock.calls).toEqual([[1], [1], [1]])
  })

  it('tries four times if nothing else is asked for', async () => {
    const operation = vi.fn().mockRejectedValue(new Error('no'))
    await expect(
      batchAsyncOperations('test', [1], operation, { logger })
    ).rejects.toThrow('no')
    expect(operation).toHaveBeenCalledTimes(4)
  })

  it('keeps no results if it is told to drop them', async () => {
    const operation = vi.fn(async (n: number) => n)
    const options = { dropReturns: true, logger }
    await expect(
      batchAsyncOperations('test', [1, 2], operation, options)
    ).resolves.toBe(true)
    expect(operation).toHaveBeenCalledTimes(2)
  })

  it('has nothing to do without parameters', async () => {
    const operation = vi.fn()
    await expect(
      batchAsyncOperations('test', [], operation, { logger })
    ).resolves.toEqual([])
    expect(operation).not.toHaveBeenCalled()
  })

  it('says what it does, by name', async () => {
    const log = vi.spyOn(console, 'log').mockReturnValue()
    try {
      let failed = false
      await batchAsyncOperations('download', ['x'], async () => {
        if (failed) return
        failed = true
        throw new Error('broken')
      })
      expect(log.mock.calls.flat()).toEqual([
        '[download] Starting batched operation...',
        '[download] Processing batch 1 out of 1...',
        '[download] Queuing operation 1/1...',
        '[download] ...failure in operation 1/1: "Error: broken". Triggering retry 1...'
      ])
    } finally {
      log.mockRestore()
    }
  })
})
