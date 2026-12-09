// The worker's refresh loop: one in-flight OpenRouter refresh per key epoch, the background timer
// and the startup read. The network work and its side effects stay with the worker; this only
// decides when they run, and tells the panel when a cycle ends.
import { errText } from '../core/errors'

export type RefreshResult = { ok: true } | { ok: false; error: string }

export type RefreshDeps = {
  /** Whether each account is configured; a cycle refreshes whichever key is stored. */
  hasOpenRouter(): Promise<boolean>
  hasDeepSeek(): Promise<boolean>
  /** One OpenRouter refresh; `superseded()` turns true when the key changed under it. */
  refreshOpenRouter(superseded: () => boolean): Promise<RefreshResult>
  /** A DeepSeek-only cycle: read the balance and run its side effects, in one view cycle. */
  refreshDeepSeekCycle(): Promise<void>
  notifyReportChanged(): void
  postStatus(): Promise<void>
  /** The person's refresh interval, in minutes. */
  intervalMinutes(): Promise<number>
  /** When each account was last read, for the startup freshness guard; null when never. */
  openRouterReadAt(): Promise<number | null>
  deepSeekReadAt(): Promise<number | null>
  detach(work: Promise<unknown>): void
  log(message: string): void
}

/** A restart re-reads an account only when its last reading is older than this, so a quick restart is cheap. */
const STARTUP_STALE_MS = 60_000
const staleAtStartup = (at: number | null): boolean => at === null || Date.now() - at > STARTUP_STALE_MS

export class RefreshCoordinator {
  /** Bumped whenever the key is saved or cleared; a refresh started under an older value is discarded. */
  private epoch = 0
  private refreshing: Promise<RefreshResult> | null = null
  private refreshEpoch = -1
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: RefreshDeps) {}

  /** The key was saved or cleared: a refresh started before this must not be written. */
  invalidate(): void {
    this.epoch++
  }

  isRefreshing(): boolean {
    return this.refreshing !== null
  }

  // Refreshes share one in-flight run, except after the key changed: that one waits for the old run
  // (which will discard its result) and then starts afresh.
  refresh(): Promise<RefreshResult> {
    if (this.refreshing && this.refreshEpoch === this.epoch) return this.refreshing
    const previous = this.refreshing
    const startedAt = this.epoch
    this.refreshEpoch = startedAt
    const mine: Promise<RefreshResult> = (async () => {
      if (previous) await previous.catch(() => undefined)
      return this.deps.refreshOpenRouter(() => this.epoch !== startedAt)
    })().finally(async () => {
      if (this.refreshing === mine) this.refreshing = null
      await this.finished()
    })
    this.refreshing = mine
    this.deps.detach(this.deps.postStatus())
    return mine
  }

  /** One background cycle refreshes whichever accounts are configured. */
  async refreshConfigured(): Promise<void> {
    if (await this.deps.hasOpenRouter()) {
      await this.refresh()
      return
    }
    if (!(await this.deps.hasDeepSeek())) return
    // DeepSeek on its own: a failing side effect (status bar, alert) is logged, as in a refresh,
    // and must not skip the panel notification: storage may already be newer than the panel.
    try {
      await this.deps.refreshDeepSeekCycle()
    } catch (e) {
      this.deps.log(`post-refresh step failed: ${errText(e)}`)
    }
    await this.finished()
  }

  async reschedule(): Promise<void> {
    const minutes = await this.deps.intervalMinutes()
    // Clear only after the await, so concurrent calls cannot each leave a timer behind.
    if (this.timer) clearInterval(this.timer)
    const handle = setInterval(() => {
      this.deps.detach(this.refreshConfigured())
    }, minutes * 60_000)
    // Don't hold the process open on the timer alone (the host keeps the worker alive).
    ;(handle as unknown as { unref?: () => void }).unref?.()
    this.timer = handle
  }

  /** Refresh on start so the status bar is current, but only when the cache is older than a minute. */
  async startup(): Promise<void> {
    if (await this.deps.hasOpenRouter()) {
      if (staleAtStartup(await this.deps.openRouterReadAt())) await this.refresh()
      return
    }
    // A DeepSeek-only setup still gets a first reading, with the same freshness guard.
    if (!(await this.deps.hasDeepSeek())) return
    if (staleAtStartup(await this.deps.deepSeekReadAt())) await this.refreshConfigured()
  }

  /** A finished cycle always tells the panel, even when a side effect failed. */
  private async finished(): Promise<void> {
    try {
      this.deps.notifyReportChanged()
      await this.deps.postStatus()
    } catch (e) {
      this.deps.log(`could not notify the panel: ${errText(e)}`)
    }
  }
}
