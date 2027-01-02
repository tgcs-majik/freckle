import { expect, test, vi } from 'vitest'
import AggregateQueue from './aggregateQueue.js'
import BufferQueue from './bufferQueue.js'

test('hands everything to both of its queues', async () => {
  const queues = [new BufferQueue<string>(), new BufferQueue<string>()] as const
  const disposed = queues.map((queue) => vi.spyOn(queue, 'disposeAsync'))
  const both = new AggregateQueue(...queues)

  both.add('item')
  await both.disposeAsync()

  for (const queue of queues) expect(queue.values()).toEqual(['item'])
  for (const dispose of disposed) expect(dispose).toHaveBeenCalledOnce()
  expect(() => both.values()).toThrow('Not implemented')
})
