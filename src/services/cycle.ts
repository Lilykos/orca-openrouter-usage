/**
 * One slow reading shared by the steps of a refresh cycle, and read afresh everywhere else.
 *
 * A refresh cycle asks for the DeepSeek view twice (status bar, then its alert). `cycle` keeps the
 * first answer for the rest of that cycle and drops it on both edges, so no step sees a stale
 * reading and no cycle reads the account twice.
 *
 * An update outside the cycle (a settings change, the startup bar, a connection test) can run while
 * the cycle is still reading the account, and would otherwise leave that pre-refresh answer behind.
 * The cycle `clear`s it once the new balance has landed, before the bar and alert ask again.
 */
export class CycleView<T> {
  private reading: Promise<T> | null = null
  private open = false

  constructor(private readonly load: () => Promise<T>) {}

  async cycle<R>(work: () => Promise<R>): Promise<R> {
    this.open = true
    this.reading = null
    try {
      return await work()
    } finally {
      this.open = false
      this.reading = null
    }
  }

  /** Forget the reading cached so far, so the next `read` sees the account as it is now. */
  clear(): void {
    this.reading = null
  }

  read(): Promise<T> {
    if (!this.open) return this.load()
    return (this.reading ??= this.load())
  }
}
