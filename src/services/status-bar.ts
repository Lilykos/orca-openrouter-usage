// The worker's one status-bar item: what is left, what was spent today and how close the runway is.
// Reads the account figures and the DeepSeek view, and posts a single host call.
import type { DeepSeekView, KeyInfo, Settings } from '../protocol'
import { usd } from '../core/format'
import { todaySpend } from '../core/report'

export type StatusBarUpdate = { text?: string; tone?: 'neutral' | 'warning' | 'danger'; tooltip?: string; visible?: boolean }

export type StatusBarDeps = {
  settings(): Promise<Settings>
  cache(): Promise<{ credits: { totalCredits: number; totalUsage: number } | null; keys: KeyInfo[] }>
  meta(): Promise<{ authFailed?: boolean; lastError: string | null }>
  hasManagementKey(): Promise<boolean>
  /** The DeepSeek view, shared with the alerts within one refresh cycle. */
  deepSeekView(): Promise<DeepSeekView | null>
  post(update: StatusBarUpdate): Promise<void>
}

export class StatusBarPresenter {
  constructor(private readonly deps: StatusBarDeps) {}

  async update(): Promise<void> {
    const settings = await this.deps.settings()
    if (!settings.statusBar) {
      await this.deps.post({ visible: false })
      return
    }
    const cache = await this.deps.cache()
    if (!(await this.deps.hasManagementKey())) {
      await this.deps.post({ text: 'OpenRouter: set up', tone: 'neutral', visible: true })
      return
    }
    const meta = await this.deps.meta()
    if (meta.authFailed) {
      await this.deps.post({
        text: 'OpenRouter: key rejected',
        tone: 'danger',
        tooltip: 'OpenRouter rejected the stored key. Open the OpenRouter Usage panel, Settings tab, to replace it.',
        visible: true,
      })
      return
    }
    if (!cache.credits) {
      await this.deps.post({
        text: meta.lastError ? 'OpenRouter: unavailable' : 'OpenRouter: loading…',
        tone: meta.lastError ? 'warning' : 'neutral',
        tooltip: meta.lastError ?? 'Fetching your OpenRouter usage',
        visible: true,
      })
      return
    }
    const remaining = cache.credits.totalCredits - cache.credits.totalUsage
    const today = todaySpend(cache.keys, settings.includeByok)
    const low = settings.lowBalanceUsd
    let tone: 'neutral' | 'warning' | 'danger' = low > 0 && remaining <= low / 2 ? 'danger' : low > 0 && remaining <= low ? 'warning' : 'neutral'
    const lines = [`OpenRouter: ${usd(remaining)} left · ${usd(today)} today`]
    // The text is what was spent today: OpenRouter plus DeepSeek when it is in dollars.
    let spent = today
    const ds = await this.deps.deepSeekView()
    if (ds) {
      if (ds.authFailed) lines.push('DeepSeek: key rejected')
      for (const b of ds.balances) {
        const money = b.currency === 'USD' ? usd : (n: number) => `${n.toFixed(2)} ${b.currency}`
        const parts = [`${money(b.total)} left`]
        if (b.spentToday != null) parts.push(`about ${money(b.spentToday)} today`)
        lines.push(`DeepSeek: ${parts.join(' · ')}`)
        if (b.currency === 'USD' && b.spentToday != null) spent += b.spentToday
        if (ds.available === false || (b.daysLeft != null && b.daysLeft <= 1)) tone = 'danger'
        else if (b.daysLeft != null && b.daysLeft <= 3 && tone === 'neutral') tone = 'warning'
      }
      if (ds.authFailed && tone === 'neutral') tone = 'warning'
    }
    await this.deps.post({
      text: `${usd(spent)} today`,
      tone,
      // Orca shows tooltips on one line, so the accounts are separated rather than stacked.
      tooltip: lines.join(' | '),
      visible: true,
    })
  }
}
