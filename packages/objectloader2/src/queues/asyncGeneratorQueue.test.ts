import { describe, expect, test } from 'vitest'
import AsyncGeneratorQueue from './asyncGeneratorQueue.js'

describe('AsyncGeneratorQueue', () => {
  /** Reads the queue to its end, and keeps what came and how it ended */
  const read = (
    queue: AsyncGeneratorQueue<number>
  ): { values: number[]; end: Promise<void> } => {
    const values: number[] = []
    const end = (async (): Promise<void> => {
      for await (const value of queue.consume()) values.push(value)
    })()
    return { values, end }
  }
  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

  test('gives what was there before, and what comes later', async () => {
    const queue = new AsyncGeneratorQueue<number>()
    queue.add(1)
    queue.add(2)
    const { values, end } = read(queue)
    await wait()
    queue.add(3)
    await wait()
    expect(values).toEqual([1, 2, 3])

    queue.add(4)
    await queue.disposeAsync()
    await end
    expect(values).toEqual([1, 2, 3, 4])
  })

  test('ends for who waits when it is disposed', async () => {
    const queue = new AsyncGeneratorQueue<number>()
    const { values, end } = read(queue)
    await wait()
    await queue.disposeAsync()
    await end
    expect(values).toEqual([])
  })

  test('gives what was there, and then the first error', async () => {
    const queue = new AsyncGeneratorQueue<number>()
    queue.add(1)
    queue.fail(new Error('first'))
    queue.fail(new Error('second'))
    const { values, end } = read(queue)
    await expect(end).rejects.toThrow('first')
    expect(values).toEqual([1])
  })

  test('gives an error to who waits', async () => {
    const queue = new AsyncGeneratorQueue<number>()
    const { end } = read(queue)
    const result = expect(end).rejects.toThrow('The connection is gone')
    await wait()
    queue.fail(new Error('The connection is gone'))
    await result
  })
})
