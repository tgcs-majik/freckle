import Queue from './queue.js'

export default class AsyncGeneratorQueue<T> implements Queue<T> {
  #buffer: T[] = []
  #waiting: (() => void)[] = []
  #finished = false
  #error?: Error

  add(value: T): void {
    this.#buffer.push(value)
    this.#waiting.shift()?.()
  }

  /**
   * Nothing more will come, because of this error. Consumers get what is there, and then the error
   */
  fail(error: Error): void {
    this.#error ??= error
    this.#wakeAll()
  }

  async *consume(): AsyncGenerator<T> {
    while (true) {
      if (this.#buffer.length > 0) {
        yield this.#buffer.shift()! // Yield available values
      } else if (this.#error) {
        throw this.#error
      } else if (this.#finished) {
        return
      } else {
        await new Promise<void>((resolve) => this.#waiting.push(resolve))
      }
    }
  }

  disposeAsync(): Promise<void> {
    this.#finished = true
    this.#wakeAll()
    return Promise.resolve()
  }

  #wakeAll(): void {
    this.#waiting.splice(0).forEach((wake) => wake())
  }
}
