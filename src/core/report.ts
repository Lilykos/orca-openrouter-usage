// Pure report builder: /activity rows and key totals in, the Report contract out. No I/O.
// All dates are UTC 'YYYY-MM-DD'. "Today" is the UTC date of `now`; rows are only ever completed days.

import type {
  Balance,
  DailyBar,
  DayRow,
  KeyInfo,
  LimitReset,
  Measure,
  Range,
  Ranked,
  Report,
  ReportKey,
  Tiles,
  TokenMix,
} from '../protocol'
import type { Snapshot } from './history'
import { DAY_MS, addDays, daysBetween, daysInMonth, monthStart, utcDay } from './dates'

export interface ReportInput {
  rows: DayRow[]
  keys: KeyInfo[]
  /** Per-key /activity rows keyed by key hash (completed days only). */
  keyRows: Record<string, DayRow[]>
  credits: { totalCredits: number; totalUsage: number }
  snapshots: Snapshot[]
  now: number
  range: Range
  measure: Measure
  includeByok: boolean
  monthlyBudgetUsd?: number
  stale: Report['stale']
}

const BURN_DAYS = 7

/** Completed days each range covers; 'all' is unbounded. */
export const RANGE_DAYS: Record<Exclude<Range, 'all'>, number> = { '7d': 7, '30d': 30 }

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const strOr = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

/** Completed days a range covers before today; null for 'all'. */
const rangeDays = (range: Range): number | null => (range === 'all' ? null : RANGE_DAYS[range])

/** One range's boundaries, worked out once so every section of the report agrees. */
export interface Window {
  today: string
  yesterday: string
  /** Earliest completed day stored, or null when there is no history. */
  firstStored: string | null
  /** First completed day in the range; for 'all', the first stored day. */
  startDay: string | null
  /** Every completed day in the range, oldest first. */
  days: string[]
  /** Days the range covers; null for 'all'. */
  count: number | null
  /** First day of the equal period before the range; null for 'all'. */
  previousStart: string | null
  /** First day of the burn window, which ignores the range. */
  burnFrom: string
  /** First day of the current UTC month. */
  monthStart: string
}

/** Every UTC day from `from` to `to` inclusive, oldest first. */
function daySpan(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

function prepareWindow(rows: DayRow[], range: Range, now: number): Window {
  const today = utcDay(now)
  const yesterday = addDays(today, -1)
  const stored = rows.map((r) => r.date).filter((d) => !!d && d < today)
  const firstStored = stored.length > 0 ? stored.reduce((a, b) => (a < b ? a : b)) : null
  const count = rangeDays(range)
  const startDay = count !== null ? addDays(today, -count) : firstStored
  return {
    today,
    yesterday,
    firstStored,
    startDay,
    days: startDay === null ? [] : daySpan(startDay, yesterday),
    count,
    previousStart: count === null ? null : addDays(today, -2 * count),
    burnFrom: addDays(today, -BURN_DAYS),
    monthStart: monthStart(today),
  }
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Which usage fields a key's limit resets on; lifetime totals for a key with no reset period. */
const RESET_FIELDS: Record<LimitReset, { usage: (k: KeyInfo) => number; byok: (k: KeyInfo) => number | undefined }> = {
  daily: { usage: (k) => k.usageDaily, byok: (k) => k.byokUsageDaily },
  weekly: { usage: (k) => k.usageWeekly, byok: (k) => k.byokUsageWeekly },
  monthly: { usage: (k) => k.usageMonthly, byok: (k) => k.byokUsageMonthly },
}

/** The API's reset string as a known period, or null when absent or unknown. */
const asLimitReset = (v: unknown): LimitReset | null =>
  typeof v === 'string' && Object.hasOwn(RESET_FIELDS, v) ? (v as LimitReset) : null

export function normalizeActivity(apiRows: any[]): DayRow[] {
  return (apiRows ?? []).map((r) => ({
    date: strOr(r?.date).slice(0, 10),
    model: strOr(r?.model, strOr(r?.model_permaslug)),
    endpoint: strOr(r?.endpoint_id),
    usage: num(r?.usage),
    byokUsage: num(r?.byok_usage_inference),
    requests: num(r?.requests),
    prompt: num(r?.prompt_tokens),
    completion: num(r?.completion_tokens),
    reasoning: num(r?.reasoning_tokens),
    cached: num(r?.cached_tokens),
  }))
}

export function normalizeKeys(apiKeys: any[]): KeyInfo[] {
  return (apiKeys ?? []).map((k) => ({
    hash: strOr(k?.hash),
    name: strOr(k?.name),
    label: strOr(k?.label),
    disabled: k?.disabled === true,
    limit: k?.limit == null ? null : num(k.limit),
    limitRemaining: k?.limit_remaining == null ? null : num(k.limit_remaining),
    usage: num(k?.usage),
    usageDaily: num(k?.usage_daily),
    usageWeekly: num(k?.usage_weekly),
    usageMonthly: num(k?.usage_monthly),
    byokUsage: num(k?.byok_usage),
    byokUsageDaily: num(k?.byok_usage_daily),
    byokUsageWeekly: num(k?.byok_usage_weekly),
    byokUsageMonthly: num(k?.byok_usage_monthly),
    limitReset: asLimitReset(k?.limit_reset),
    includeByokInLimit: k?.include_byok_in_limit === true,
    expiresAt: typeof k?.expires_at === 'string' && Number.isFinite(Date.parse(k.expires_at)) ? k.expires_at : null,
    lastUsedAt: typeof k?.last_used_at === 'string' ? k.last_used_at : null,
  }))
}

/** Cost of one row in USD; BYOK spend is included only when asked for. */
export function rowCost(row: DayRow, includeByok: boolean): number {
  return includeByok ? row.usage + row.byokUsage : row.usage
}

export function todaySpend(keys: KeyInfo[], includeByok: boolean): number {
  return keys.reduce((sum, k) => sum + k.usageDaily + (includeByok ? k.byokUsageDaily ?? 0 : 0), 0)
}

function keyHealth(k: KeyInfo, now: number): ReportKey['health'] {
  const expires = k.expiresAt ? Date.parse(k.expiresAt) : NaN
  const expiry = expires <= now ? 'expired' : expires <= now + 7 * DAY_MS ? 'expiring' : null
  if (k.limit === null) return { expiry, limit: null, usedFraction: null }
  const fields = k.limitReset ? RESET_FIELDS[k.limitReset] : null
  const usage = fields ? fields.usage(k) : k.usage
  const byok = fields ? fields.byok(k) : k.byokUsage
  const remaining = k.limitRemaining ?? k.limit - usage - (k.includeByokInLimit ? byok ?? 0 : 0)
  const usedFraction = k.limit > 0 ? Math.min(1, Math.max(0, 1 - remaining / k.limit)) : 1
  return { expiry, limit: k.limit === 0 || remaining <= 0 ? 'exhausted' : usedFraction >= 0.9 ? 'near' : null, usedFraction }
}

/** One pile of token counts; prompt and completion are the measure's tokens. */
interface TokenTotals {
  prompt: number
  completion: number
}

/** The active measure for one row: cost in USD, or prompt + completion tokens. */
function valueOf(row: DayRow, measure: Measure, includeByok: boolean): number {
  return measure === 'cost' ? rowCost(row, includeByok) : tokens(row)
}

const tokens = (t: TokenTotals): number => t.prompt + t.completion

/** Running sums over a set of rows. `cost` follows the BYOK setting; `usage` never does. */
export interface Totals extends TokenTotals {
  cost: number
  usage: number
  requests: number
  reasoning: number
  cached: number
}

const zeroTotals = (): Totals => ({ cost: 0, usage: 0, requests: 0, prompt: 0, completion: 0, reasoning: 0, cached: 0 })

/** Add one row to an accumulator. The only place rows are summed by hand. */
function addRow(acc: Totals, row: DayRow, includeByok: boolean): void {
  acc.cost += rowCost(row, includeByok)
  acc.usage += row.usage
  acc.requests += row.requests
  acc.prompt += row.prompt
  acc.completion += row.completion
  acc.reasoning += row.reasoning
  acc.cached += row.cached
}

/** The range's token mix: cached prompt, the rest of the prompt, completion, reasoning. */
const mixOf = (t: Totals): TokenMix => ({
  cachedPrompt: t.cached,
  uncachedPrompt: Math.max(0, t.prompt - t.cached),
  completion: t.completion,
  reasoning: t.reasoning,
})

/** Completed UTC days only (never today), starting at `startDay` when it is known. */
const completedDays = (rows: DayRow[], today: string, startDay: string | null): DayRow[] =>
  rows.filter((r) => !!r.date && r.date < today && (startDay === null || r.date >= startDay))

/** Completed UTC days only (never today), limited to the range. */
export function filterRows(rows: DayRow[], range: Range, now: number): DayRow[] {
  const today = utcDay(now)
  const count = rangeDays(range)
  return completedDays(rows, today, count === null ? null : addDays(today, -count))
}

/** True when a key could have spend in the last ~30 days, so its /activity is worth fetching. */
export function keyMayHaveRecentActivity(k: KeyInfo, now: number): boolean {
  return k.usage + (k.byokUsage ?? 0) > 0 && k.lastUsedAt !== null && Date.parse(k.lastUsedAt) >= now - 32 * DAY_MS
}

/** True when history reaches back over a whole equal period before the range. */
function canCompare(win: Window): boolean {
  return win.previousStart !== null && win.firstStored !== null && win.firstStored <= win.previousStart
}

/** One day's bars: the measure's total and per-model values, plus its token mix. */
interface DaySums {
  total: number
  byModel: Record<string, number>
  mix: TokenMix
}

/** One model's sums over the range, with its per-day measured values for the sparkline. */
export interface ModelTotals {
  totals: Totals
  series: Map<string, number>
}

/** Everything the sections need, gathered in one walk over the rows. */
export interface WindowAggregate {
  /** Sums over the range's completed days. */
  scoped: Totals
  /** Bars for the range's completed days; idle days are filled in by `buildDaily`. */
  days: Map<string, DaySums>
  /** Cost and tokens per stored day over all history, for the heatmap. */
  heat: Map<string, { cost: number; tokens: number }>
  /** Per-model sums over the range. */
  models: Map<string, ModelTotals>
  /** Per-model cost in the equal period before the range. */
  previousModels: Map<string, number>
  previousCost: number
  /** Credit usage (BYOK excluded) and cost over the burn window. */
  burnUsage: number
  burnCost: number
  /** Spend over the current UTC month: started from today's key totals, then completed days. */
  monthToDate: number
}

const emptyMix = (): TokenMix => ({ cachedPrompt: 0, uncachedPrompt: 0, completion: 0, reasoning: 0 })

/**
 * One pass over the rows, feeding every section that needs a slice of them: the range, its bars,
 * the previous period, the burn window, the month and the heatmap. Idle days add nothing.
 * `today` seeds the month total, which the original summed today-then-history order.
 */
function aggregate(rows: DayRow[], win: Window, measure: Measure, inc: boolean, today: number): WindowAggregate {
  const compare = canCompare(win)
  const { startDay, previousStart } = win
  const agg: WindowAggregate = {
    scoped: zeroTotals(),
    days: new Map(),
    heat: new Map(),
    models: new Map(),
    previousModels: new Map(),
    previousCost: 0,
    burnUsage: 0,
    burnCost: 0,
    monthToDate: today,
  }
  for (const r of rows) {
    // /activity rows for today (or with no date) are not part of any completed-day section.
    if (!r.date || r.date >= win.today) continue
    const cost = rowCost(r, inc)

    let heat = agg.heat.get(r.date)
    if (!heat) agg.heat.set(r.date, (heat = { cost: 0, tokens: 0 }))
    heat.cost += cost
    heat.tokens += tokens(r)

    if (r.date >= win.burnFrom) {
      agg.burnUsage += r.usage
      agg.burnCost += cost
    }
    if (r.date >= win.monthStart) agg.monthToDate += cost

    if (compare && previousStart !== null && startDay !== null && r.date >= previousStart && r.date < startDay) {
      agg.previousCost += cost
      agg.previousModels.set(r.model, (agg.previousModels.get(r.model) ?? 0) + cost)
    }

    if (startDay === null || r.date < startDay) continue
    addRow(agg.scoped, r, inc)

    const v = valueOf(r, measure, inc)
    let day = agg.days.get(r.date)
    if (!day) agg.days.set(r.date, (day = { total: 0, byModel: {}, mix: emptyMix() }))
    day.total += v
    day.byModel[r.model] = (day.byModel[r.model] ?? 0) + v
    day.mix.cachedPrompt += r.cached
    day.mix.uncachedPrompt += Math.max(0, r.prompt - r.cached)
    day.mix.completion += r.completion
    day.mix.reasoning += r.reasoning

    let model = agg.models.get(r.model)
    if (!model) agg.models.set(r.model, (model = { totals: zeroTotals(), series: new Map() }))
    addRow(model.totals, r, inc)
    model.series.set(r.date, (model.series.get(r.date) ?? 0) + v)
  }
  return agg
}

/** Tiles: spend and token counts from the range, "today" from key totals only. */
export function buildTiles(scoped: Totals, today: number): Omit<Tiles, 'monthToDate' | 'monthProjected'> {
  return {
    spend: scoped.cost,
    today,
    tokensIn: scoped.prompt,
    tokensOut: scoped.completion,
    reasoning: scoped.reasoning,
    requests: scoped.requests,
    avgCostPerRequest: scoped.requests > 0 ? scoped.cost / scoped.requests : null,
    cacheHitRate: scoped.prompt > 0 ? scoped.cached / scoped.prompt : null,
  }
}

/** Daily bars: one per completed UTC day in the range, zero-filled, plus today's partial bar for cost. */
export function buildDaily(win: Window, days: Map<string, DaySums>, measure: Measure, today: number): DailyBar[] {
  const out = win.days.map((d): DailyBar => {
    const day = days.get(d)
    return { date: d, total: day?.total ?? 0, byModel: day?.byModel ?? {}, mix: day?.mix ?? emptyMix(), partial: false }
  })
  if (measure === 'cost') out.push({ date: win.today, total: today, byModel: {}, mix: emptyMix(), partial: true })
  return out
}

/** Heatmap: daily cost over all completed history, ignoring the range. */
export function buildHeatmap(win: Window, heat: Map<string, { cost: number; tokens: number }>): Report['heatmap'] {
  // /activity has no rows for idle days, but the calendar places cells by position: fill every day.
  if (win.firstStored === null) return []
  return daySpan(win.firstStored, win.yesterday).map((d) => ({ date: d, cost: heat.get(d)?.cost ?? 0, tokens: heat.get(d)?.tokens ?? 0 }))
}

/** How this range's spend compares with the equal period before it. */
export function buildComparison(win: Window, current: number, previous: number): Report['comparison'] {
  if (!canCompare(win)) return null
  return {
    days: win.count!,
    current,
    previous,
    changePercent: previous > 0 ? (current - previous) / previous * 100 : current > 0 ? null : 0,
  }
}

/** Balance and runway; the recent daily spend is also the month projection's rate. */
export function buildBalance(
  credits: ReportInput['credits'],
  agg: WindowAggregate,
  hasRows: boolean,
): { balance: Balance; recentSpendPerDay: number | null } {
  const burnPerDay = hasRows ? agg.burnUsage / BURN_DAYS : null
  const recentSpendPerDay = hasRows ? agg.burnCost / BURN_DAYS : null
  const remaining = credits.totalCredits - credits.totalUsage
  return {
    balance: { remaining, burnPerDay, daysLeft: burnPerDay !== null && burnPerDay > 0 ? remaining / burnPerDay : null },
    recentSpendPerDay,
  }
}

/**
 * The two UTC-month tiles the monthly-budget alert reads: month so far and where it lands at the
 * recent daily rate. Built from the rows and key totals alone, without the rest of a report.
 */
export function buildMonthTiles(input: {
  rows: DayRow[]
  keys: KeyInfo[]
  now: number
  includeByok: boolean
}): Pick<Tiles, 'monthToDate' | 'monthProjected'> {
  const win = prepareWindow(input.rows, 'all', input.now)
  const agg = aggregate(input.rows, win, 'cost', input.includeByok, todaySpend(input.keys, input.includeByok))
  const recentSpendPerDay = input.rows.length > 0 ? agg.burnCost / BURN_DAYS : null
  return buildMonth(win, agg.monthToDate, recentSpendPerDay)
}

/** Ranked models by the active measure, with their previous-period cost and daily series. */
export function rankModels(
  models: Map<string, ModelTotals>,
  previousModels: Map<string, number>,
  days: string[],
  measure: Measure,
  compare: boolean,
): Ranked[] {
  const measured = (e: Ranked): number => (measure === 'cost' ? e.cost : tokens(e))
  const out = [...models.entries()].map(([name, m]): Ranked => {
    const mTokens = tokens(m.totals) / 1e6
    return {
      name,
      cost: m.totals.cost,
      previousCost: compare ? previousModels.get(name) ?? 0 : null,
      requests: m.totals.requests,
      prompt: m.totals.prompt,
      completion: m.totals.completion,
      reasoning: m.totals.reasoning,
      cached: m.totals.cached,
      costPerMTok: mTokens > 0 ? m.totals.cost / mTokens : null,
      series: days.map((d) => m.series.get(d) ?? 0),
    }
  })
  return out.sort((a, b) => measured(b) - measured(a) || byName(a.name, b.name))
}

/** This month so far (UTC calendar month) and where it lands at the recent daily rate. */
export function buildMonth(win: Window, monthToDate: number, recentSpendPerDay: number | null): Pick<Tiles, 'monthToDate' | 'monthProjected'> {
  const dayOfMonth = daysBetween(win.monthStart, win.today) + 1
  const daysThisMonth = daysInMonth(win.today)
  return {
    monthToDate,
    monthProjected: recentSpendPerDay === null ? null : monthToDate + recentSpendPerDay * (daysThisMonth - dayOfMonth),
  }
}

/** Today's credit-balance snapshots, oldest first. */
function buildIntraday(snapshots: ReportInput['snapshots'], win: Window): Report['intraday'] {
  return snapshots
    .filter((s) => utcDay(s.t) === win.today)
    .sort((a, b) => a.t - b.t)
    .map((s) => ({ t: s.t, remaining: s.totalCredits - s.totalUsage }))
}

/** One row per key, with its spend for every range and its health. */
export function buildKeys(keys: KeyInfo[], keyRows: Record<string, DayRow[]>, range: Range, inc: boolean, now: number): ReportKey[] {
  return keys.map((k): ReportKey => {
    const spendIn = (rg: Range): number | null => {
      if (rg === 'all') return k.usage + (inc ? k.byokUsage ?? 0 : 0)
      if (keyRows[k.hash]) return filterRows(keyRows[k.hash], rg, now).reduce((s, r) => s + rowCost(r, inc), 0)
      return keyMayHaveRecentActivity(k, now) ? null : 0
    }
    const spendByRange = { '7d': spendIn('7d'), '30d': spendIn('30d'), all: spendIn('all') }
    return { ...k, agent: null, spend: spendByRange[range], spendByRange, health: keyHealth(k, now) }
  })
}

/** Days of completed history we hold, from the first stored day to yesterday. */
const historyDays = (win: Window): number => (win.firstStored === null ? 0 : daysBetween(win.firstStored, win.yesterday) + 1)

export function buildReport(input: ReportInput): Report {
  const { rows, keys, keyRows, credits, snapshots, now, range, measure, includeByok, stale } = input
  const win = prepareWindow(rows, range, now)
  const today = todaySpend(keys, includeByok)
  const agg = aggregate(rows, win, measure, includeByok, today)
  const tiles = buildTiles(agg.scoped, today)
  const { balance, recentSpendPerDay } = buildBalance(credits, agg, rows.length > 0)

  return {
    generatedAt: now,
    range,
    measure,
    includeByok,
    rangeStart: win.startDay,
    balance,
    tiles: { ...tiles, ...buildMonth(win, agg.monthToDate, recentSpendPerDay) },
    monthlyBudgetUsd: input.monthlyBudgetUsd ?? 0,
    comparison: buildComparison(win, agg.scoped.cost, agg.previousCost),
    daily: buildDaily(win, agg.days, measure, tiles.today),
    models: rankModels(agg.models, agg.previousModels, win.days, measure, canCompare(win)),
    keys: buildKeys(keys, keyRows, range, includeByok, now),
    mix: mixOf(agg.scoped),
    heatmap: buildHeatmap(win, agg.heat),
    intraday: buildIntraday(snapshots, win),
    historyDays: historyDays(win),
    stale: stale ? { ...stale } : null,
  }
}
