// The contract between panel/index.html, src/worker.ts and src/core/*. Pure types, no runtime.
// Money is USD. Dates are 'YYYY-MM-DD' (UTC). Tokens and counts are integers.

export type Range = '7d' | '30d' | 'all'
export type Measure = 'cost' | 'tokens'
export type ExportKind = 'daily' | 'models' | 'keys'
export interface CsvExport { suggestedName: string; mimeType: string; data: string }

/** The worker's answer to an action: a success carrying `T`'s fields, or a plain-English error. */
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

/** How often an API key's spending limit resets. */
export type LimitReset = 'daily' | 'weekly' | 'monthly'

/** One /activity row, normalised. `date` is the first 10 chars of the API's date string. */
export interface DayRow {
  date: string
  model: string
  endpoint: string
  usage: number
  byokUsage: number
  requests: number
  prompt: number
  completion: number
  reasoning: number
  cached: number
}

export interface KeyInfo {
  hash: string
  name: string
  label: string
  disabled: boolean
  limit: number | null
  limitRemaining: number | null
  usage: number
  usageDaily: number
  usageWeekly: number
  usageMonthly: number
  /** Optional only for keys saved by versions before 1.1.0. */
  byokUsage?: number
  byokUsageDaily?: number
  byokUsageWeekly?: number
  byokUsageMonthly?: number
  limitReset?: LimitReset | null
  includeByokInLimit?: boolean
  expiresAt?: string | null
  lastUsedAt: string | null
}

/** A key as shown in the report: its totals plus its spend for the active range. */
export interface ReportKey extends KeyInfo {
  /** Spend in the range (USD): rolling completed days for 7d/30d, lifetime for 'all'; null while not yet fetched. */
  spend: number | null
  /** The same figure for every range, so the Keys view can switch range without a new report. */
  spendByRange: Record<Range, number | null>
  /** The agent or app the person says uses this key (their own label, e.g. "Claude Code"); null when untagged. */
  agent: string | null
  health: {
    expiry: 'expired' | 'expiring' | null
    limit: 'exhausted' | 'near' | null
    usedFraction: number | null
  }
}

export interface Balance {
  /** Credits left, USD. */
  remaining: number
  /** Mean daily credit spend over the last 7 completed UTC days; excludes external BYOK costs. */
  burnPerDay: number | null
  /** remaining / burnPerDay, or null when burn is 0 or unknown. */
  daysLeft: number | null
}

export interface Tiles {
  spend: number
  today: number
  tokensIn: number
  tokensOut: number
  reasoning: number
  requests: number
  /** spend / requests, or null when there are no requests. */
  avgCostPerRequest: number | null
  /** cached / prompt in 0..1, or null when there are no prompt tokens. */
  cacheHitRate: number | null
  /** Spend so far this UTC month: completed days from the stored history plus today's key totals. Ignores the range. */
  monthToDate: number
  /** monthToDate plus the recent daily burn for the rest of the month; null when there is no history to project from. */
  monthProjected: number | null
}

export interface TokenMix {
  cachedPrompt: number
  uncachedPrompt: number
  /** Completion tokens; reasoning tokens are counted inside them. */
  completion: number
  reasoning: number
}

export interface DailyBar {
  date: string
  /** Total for the active measure (cost or tokens). */
  total: number
  /** Every model used that day, by value in the active measure. Empty for today (no per-model data yet). */
  byModel: Record<string, number>
  /** That day's token mix. All zeros for today. */
  mix: TokenMix
  /** True for today: built from key totals, not /activity. */
  partial: boolean
}

export interface Ranked {
  name: string
  cost: number
  /** Cost in the preceding equal period; null without enough comparison history. */
  previousCost: number | null
  requests: number
  prompt: number
  completion: number
  reasoning: number
  cached: number
  /** cost per 1M (prompt + completion) tokens, or null. */
  costPerMTok: number | null
  /** Value in the active measure for each non-partial day in `Report.daily`, in order (for sparklines). */
  series: number[]
}

export interface Report {
  generatedAt: number
  range: Range
  measure: Measure
  /** Whether spend figures include BYOK usage; the panel and CSV read this instead of re-deriving it. */
  includeByok: boolean
  /** First completed day in the range; for 'all', the first stored day; null when there is no history. */
  rangeStart: string | null
  balance: Balance
  tiles: Tiles
  monthlyBudgetUsd: number
  comparison: { days: number; current: number; previous: number; changePercent: number | null } | null
  daily: DailyBar[]
  models: Ranked[]
  keys: ReportKey[]
  /** Token mix for the range: cached prompt, uncached prompt, completion, reasoning. */
  mix: TokenMix
  /** Daily cost and tokens (prompt + completion) for the heatmap (all stored history, ignores range). */
  heatmap: { date: string; cost: number; tokens: number }[]
  /** Today's credit-balance snapshots for the intraday line: t = ms epoch, remaining = USD. */
  intraday: { t: number; remaining: number }[]
  /** Days of history we hold (from first stored day to yesterday). */
  historyDays: number
  /** Set when the last refresh failed; the report is then served from cache. */
  stale: { since: number; error: string } | null
}

/** A DeepSeek balance as the API reports it. */
export interface DeepSeekBalance {
  currency: string
  total: number
  granted: number
  toppedUp: number
}

/** What can be worked out about a DeepSeek balance from the readings kept: all estimates. */
export interface DeepSeekStats {
  spent7d: number | null
  spentMonth: number | null
  toppedUp30d: number
  projectedMonth: number | null
  daily: { date: string; spent: number }[]
  trackedSince: string | null
  runsOutOn: string | null
}

/** A DeepSeek balance plus the estimates worked out from the readings kept. */
export interface DeepSeekBalanceView extends DeepSeekBalance {
  /** Mean daily spend from balance snapshots over the last 7 days; null with under 12 hours of history. */
  burnPerDay: number | null
  daysLeft: number | null
  /** How much the balance dropped since UTC midnight, ignoring top-ups; null before today's first reading. */
  spentToday: number | null
  /** The last two weeks of readings, oldest first, at most 48 points, for a sparkline. */
  history: { t: number; total: number }[]
  stats: DeepSeekStats
}

/** The optional DeepSeek account, or null in requests when no DeepSeek key is saved. */
export interface DeepSeekView {
  /** The saved key, masked (e.g. sk-…cdef). */
  label: string
  /** DeepSeek's own flag: whether the balance is enough for API calls. Null before the first reading. */
  available: boolean | null
  balances: DeepSeekBalanceView[]
  /** When the balance was last read, ms epoch. */
  updatedAt: number | null
  /** The last failure reading the balance, in plain English; null when the last read worked. */
  error: string | null
  /** True when DeepSeek rejected the saved key. */
  authFailed: boolean
}

export interface Status {
  configured: boolean
  /** OpenRouter's masked label for the stored management key (e.g. sk-or-v1-abc...xyz), or null. */
  keyLabel: string | null
  /** Set while a refresh is running. */
  refreshing: boolean
  lastRefreshAt: number | null
  lastError: string | null
}

export type BannerColor = 'purple' | 'gold' | 'teal' | 'rose' | 'graphite'

/** Options the person can change in the panel's settings view. Mirrors the manifest's `contributes.settings`. */
export interface Settings {
  refreshMinutes: number
  /** Notify and warn in the status bar when credits left drop below this (USD). 0 = off. */
  lowBalanceUsd: number
  /** Notify once per UTC day when today's spend passes this (USD). 0 = off. */
  dailyBudgetUsd: number
  /** Warn when actual or projected UTC-month spend exceeds this; 0 = off. */
  monthlyBudgetUsd: number
  /** Show desktop notifications for balance and budget alerts. */
  notifications: boolean
  /** Show the credits-left item in Orca's status bar. */
  statusBar: boolean
  /** Count BYOK (bring your own key) usage in spend figures. */
  includeByok: boolean
  /** The credits banner's colour. */
  bannerColor: BannerColor
  /** A bold, saturated banner instead of the quiet gradient. */
  bannerVivid: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'status.get': { output: Status }
    /** Verifies the management key against OpenRouter, then stores it and refreshes. */
    'keys.save': {
      input: { mgmtKey: string }
      output: Result<{ label: string }>
    }
    /** Re-verifies the stored management key. */
    'connection.test': { output: Result<{ label: string }> }
    'keys.clear': { output: Result }
    'settings.get': { output: Settings }
    /** Validates and stores the given fields (clamping numbers), answers the full settings. */
    'settings.set': { input: Partial<Settings>; output: Settings }
    'report.get': { input: { range: Range; measure: Measure }; output: Report | null }
    /** Tags a key with the agent or app that uses it (trimmed, at most 40 characters); null or blank clears it. */
    'key.setAgent': { input: { hash: string; agent: string | null }; output: Result<{ agent: string | null }> }
    'export.csv': { input: { range: Range; kind: ExportKind }; output: CsvExport }
    'refresh': { output: Result }
    /** The DeepSeek account, or null when no DeepSeek key is saved. */
    'deepseek.get': { output: DeepSeekView | null }
    /** Verifies a DeepSeek API key by reading its balance, then stores it. */
    'deepseek.save': { input: { apiKey: string }; output: Result<{ label: string }> }
    /** Re-reads the balance with the stored DeepSeek key; a success also records the reading. */
    'deepseek.test': { output: Result }
    /** Forgets the DeepSeek key and everything read with it. */
    'deepseek.clear': { output: Result }
  }
  interface PluginPanelEvents {
    /** The worker finished a refresh; the panel should call report.get again. */
    'report.changed': { at: number }
    'status.changed': Status
  }
}
