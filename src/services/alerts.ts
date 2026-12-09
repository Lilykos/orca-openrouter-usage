// The worker's alerts: one low-balance rule for both accounts, plus the OpenRouter daily and
// monthly budgets. Each fires once per crossing and re-arms only after recovery or a settings change.
import type { DeepSeekView, KeyInfo, Settings, Tiles } from '../protocol'
import { utcDay } from '../core/dates'
import { usd } from '../core/format'
import { todaySpend } from '../core/report'
import { THRESHOLD_SETTINGS } from './settings'

/** What the worker remembers about alerts, persisted as `alerts` in storage. */
export interface AlertState {
  lowFired: boolean
  budgetFiredDate: string | null
  monthlyFiredMonth?: string | null
  /** The DeepSeek balance is below the low-balance alert, or used up; re-armed once it is back above. */
  dsLowFired?: boolean
}

/** The credit and key figures the OpenRouter alerts read from the last good refresh. */
export interface AlertCache {
  credits: { totalCredits: number; totalUsage: number } | null
  keys: KeyInfo[]
}

export type AlertDeps = {
  settings(): Promise<Settings>
  cache(): Promise<AlertCache>
  alerts(): Promise<AlertState>
  saveAlerts(next: AlertState): Promise<void>
  notify(title: string, body: string): Promise<void>
  /** Month-to-date and its projection, or null without a stored balance. */
  monthTiles(settings: Settings): Promise<Pick<Tiles, 'monthToDate' | 'monthProjected'> | null>
  /** The DeepSeek account, or null when no key is saved. */
  deepSeek(): Promise<DeepSeekView | null>
}

type LowBalance = {
  /** The account name the notification titles start with, e.g. 'OpenRouter credits'. */
  account: string
  /** The balance in USD, or null when the account reports none in dollars. */
  remaining: number | null
  threshold: number
  /** Whether the person was already told at this crossing. */
  fired: boolean
  /** DeepSeek's own flag: the balance no longer covers calls. */
  usedUp?: boolean
}

/**
 * The one low-balance rule: below the threshold (or used up) it fires once and stays fired until
 * the balance recovers. Returns whether the alert is fired, so the caller can persist the crossing.
 */
async function lowBalance(spec: LowBalance, notifications: boolean, notify: AlertDeps['notify']): Promise<boolean> {
  const below = spec.usedUp === true || (spec.remaining !== null && spec.threshold > 0 && spec.remaining < spec.threshold)
  if (!below) return false
  if (spec.fired) return true
  if (notifications) {
    if (spec.usedUp === true) await notify(`${spec.account} used up`, 'Top up to keep using the API.')
    else await notify(`${spec.account} low`, `${usd(spec.remaining ?? 0)} left (alert threshold ${usd(spec.threshold)}).`)
  }
  return true
}

export class AlertService {
  constructor(private readonly deps: AlertDeps) {}

  /** The OpenRouter credit, daily-budget and monthly-budget alerts, in the order they are checked. */
  async checkOpenRouter(): Promise<void> {
    const cache = await this.deps.cache()
    if (!cache.credits) return
    const alerts = await this.deps.alerts()
    const next = { ...alerts }
    const remaining = cache.credits.totalCredits - cache.credits.totalUsage
    const settings = await this.deps.settings()
    const low = settings.lowBalanceUsd
    next.lowFired = await lowBalance(
      { account: 'OpenRouter credits', remaining, threshold: low, fired: alerts.lowFired },
      settings.notifications,
      this.deps.notify,
    )
    const budget = settings.dailyBudgetUsd
    const today = todaySpend(cache.keys, settings.includeByok)
    const day = utcDay(Date.now())
    if (budget > 0 && today > budget && alerts.budgetFiredDate !== day) {
      next.budgetFiredDate = day
      if (settings.notifications) await this.deps.notify('OpenRouter daily budget passed', `${usd(today)} spent today (budget ${usd(budget)}).`)
    }
    // Only the two month tiles are read, not a whole report.
    const monthly = settings.monthlyBudgetUsd > 0 ? await this.deps.monthTiles(settings) : null
    const overMonthly = monthly && Math.max(monthly.monthToDate, monthly.monthProjected ?? 0) > settings.monthlyBudgetUsd
    if (overMonthly) {
      const month = day.slice(0, 7)
      if (alerts.monthlyFiredMonth !== month) {
        next.monthlyFiredMonth = month
        if (settings.notifications) {
          const projected = monthly.monthProjected === null ? '' : `; projected ${usd(monthly.monthProjected)}`
          await this.deps.notify(
            'OpenRouter monthly budget warning',
            `${usd(monthly.monthToDate)} spent this UTC month${projected} (budget ${usd(settings.monthlyBudgetUsd)}).`,
          )
        }
      }
    } else next.monthlyFiredMonth = null
    if (next.lowFired !== alerts.lowFired || next.budgetFiredDate !== alerts.budgetFiredDate || next.monthlyFiredMonth !== alerts.monthlyFiredMonth) {
      await this.deps.saveAlerts(next)
    }
  }

  /** The DeepSeek low-balance alert: the same rule as OpenRouter, plus "used up". */
  async checkDeepSeek(): Promise<void> {
    const ds = await this.deps.deepSeek()
    if (!ds || ds.authFailed) return
    const settings = await this.deps.settings()
    const usdBal = ds.balances.find((b) => b.currency === 'USD')
    const alerts = await this.deps.alerts()
    const fired = await lowBalance(
      { account: 'DeepSeek balance', remaining: usdBal?.total ?? null, threshold: settings.lowBalanceUsd, fired: alerts.dsLowFired === true, usedUp: ds.available === false },
      settings.notifications,
      this.deps.notify,
    )
    const before = alerts.dsLowFired === true
    if (fired !== before) await this.deps.saveAlerts({ ...alerts, dsLowFired: fired })
  }

  /** A threshold change re-arms only the alerts that depend on it. */
  async rearm(changed: readonly (keyof Settings)[]): Promise<void> {
    if (!changed.some((key) => THRESHOLD_SETTINGS.includes(key))) return
    const alerts = await this.deps.alerts()
    if (changed.includes('lowBalanceUsd')) {
      alerts.lowFired = false
      alerts.dsLowFired = false
    }
    if (changed.includes('dailyBudgetUsd')) alerts.budgetFiredDate = null
    if (changed.includes('monthlyBudgetUsd')) alerts.monthlyFiredMonth = null
    await this.deps.saveAlerts(alerts)
  }
}
