// The plugin's worker: owns the API keys, the network, the cache and the alerts. The panel only
// asks it for finished reports (src/protocol.ts) and never sees a key.
import type { JsonValue } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import type { BannerColor, DayRow, DeepSeekView, KeyInfo, Measure, Range, Report, Settings, Status } from './protocol'
import { OpenRouterError, createClient, getActivity, getCredits, getKeyActivity, getKeyMeta, listKeys } from './core/openrouter'
import { buildReport, keyMayHaveRecentActivity, normalizeActivity, normalizeKeys, todaySpend } from './core/report'
import { addSnapshot, mergeDays, pruneRows, type Snapshot } from './core/history'
import { startOfDay, utcDay } from './core/dates'
import { addSnapshots, addToDays, balanceHistory, burnPerDay, daysFromSnapshots, dsStats, spentSince, describeDeepSeekError, getBalance, maskKey, DeepSeekError, type DeepSeekAccount, type DeepSeekSnapshot, type DsDays } from './core/deepseek'
import { reportCsv } from './core/csv'

const MGMT_KEY = 'mgmtKey'
const DS_KEY = 'deepseekKey'

interface Cache {
  credits: { totalCredits: number; totalUsage: number } | null
  keys: KeyInfo[]
}
interface Meta {
  lastRefreshAt: number | null
  lastError: string | null
  errorSince: number | null
  /** The last refresh failed because OpenRouter rejected the key (revoked, wrong kind). */
  authFailed?: boolean
}
interface Alerts {
  lowFired: boolean
  budgetFiredDate: string | null
  monthlyFiredMonth?: string | null
  /** The DeepSeek balance is below the low-balance alert, or used up; re-armed once it is back above. */
  dsLowFired?: boolean
}
type DsMeta = { error: string | null; authFailed: boolean }
type DsCache = DeepSeekAccount & { at: number }
type KeyFetch = Record<string, { usage: number; day: string }>

type RefreshResult = { ok: true } | { ok: false; error: string }

const EMPTY_CACHE: Cache = { credits: null, keys: [] }
const EMPTY_META: Meta = { lastRefreshAt: null, lastError: null, errorSince: null }
const EMPTY_ALERTS: Alerts = { lowFired: false, budgetFiredDate: null, monthlyFiredMonth: null }
const EMPTY_DS_META: DsMeta = { error: null, authFailed: false }

/**
 * Every key this worker persists, in one place: the value it holds, what reads back when it is
 * absent, and which wipe removes it. The three lists below derive from the scopes, so a new key
 * cannot be added without deciding which wipe takes it, and none can drift out of a list by hand.
 */
interface StoreShape {
  cache: Cache
  meta: Meta
  rows: DayRow[]
  snapshots: Snapshot[]
  keyRows: Record<string, DayRow[]>
  keyFetch: KeyFetch
  keyAgents: Record<string, string>
  alerts: Alerts
  keyLabel: string | null
  dsLabel: string
  dsCache: DsCache | null
  dsSnapshots: DeepSeekSnapshot[]
  dsMeta: DsMeta
  dsDays: DsDays
}

type StoreKey = keyof StoreShape
/** What clears a stored key: the refresh cache, the account's own data, or the DeepSeek account. */
type StoreScope = 'cache' | 'account' | 'deepseek'

const STORE = {
  cache: { empty: () => EMPTY_CACHE, scope: 'cache' },
  meta: { empty: () => EMPTY_META, scope: 'cache' },
  rows: { empty: (): DayRow[] => [], scope: 'cache' },
  snapshots: { empty: (): Snapshot[] => [], scope: 'cache' },
  keyRows: { empty: (): Record<string, DayRow[]> => ({}), scope: 'cache' },
  keyFetch: { empty: (): KeyFetch => ({}), scope: 'cache' },
  keyAgents: { empty: (): Record<string, string> => ({}), scope: 'cache' },
  alerts: { empty: () => EMPTY_ALERTS, scope: 'account' },
  keyLabel: { empty: (): string | null => null, scope: 'account' },
  dsLabel: { empty: (): string => 'DeepSeek key', scope: 'deepseek' },
  dsCache: { empty: (): DsCache | null => null, scope: 'deepseek' },
  dsSnapshots: { empty: (): DeepSeekSnapshot[] => [], scope: 'deepseek' },
  dsMeta: { empty: () => EMPTY_DS_META, scope: 'deepseek' },
  dsDays: { empty: (): DsDays => ({}), scope: 'deepseek' },
} satisfies { [K in StoreKey]: { empty: () => StoreShape[K]; scope: StoreScope } }

const keysIn = (scope: StoreScope): StoreKey[] => (Object.keys(STORE) as StoreKey[]).filter((k) => STORE[k].scope === scope)
const CACHE_KEYS = keysIn('cache')
const ACCOUNT_KEYS = keysIn('account')
const DS_STORE = keysIn('deepseek')

/**
 * The one description of every user setting: its default and the values it accepts.
 *
 * `readSettings` and `applySettings` both walk this table, so a bound or default lives here once and
 * cannot drift between the two. `orca-plugin.json` cannot import TypeScript, so the manifest keeps
 * its own copy; `worker.test.ts` compares the two and fails on any drift. Adding a setting means:
 * add it to `Settings` (src/protocol.ts), add it here, then add it to the manifest.
 */
type NumberSetting = { kind: 'number'; default: number; min: number; max: number; integer: boolean }
type BooleanSetting = { kind: 'boolean'; default: boolean }
type EnumSetting = { kind: 'enum'; default: BannerColor; values: readonly BannerColor[] }

type SettingSchema = {
  [K in keyof Settings]: Settings[K] extends boolean
    ? BooleanSetting
    : Settings[K] extends number
      ? NumberSetting
      : EnumSetting
}

const numSetting = (value: number, min: number, max: number, integer = false): NumberSetting => ({ kind: 'number', default: value, min, max, integer })
const boolSetting = (value: boolean): BooleanSetting => ({ kind: 'boolean', default: value })
const enumSetting = (value: BannerColor, values: readonly BannerColor[]): EnumSetting => ({ kind: 'enum', default: value, values })

export const SETTINGS_SCHEMA = {
  refreshMinutes: numSetting(5, 1, 120, true),
  lowBalanceUsd: numSetting(5, 0, 1_000_000),
  dailyBudgetUsd: numSetting(0, 0, 1_000_000),
  monthlyBudgetUsd: numSetting(0, 0, 1_000_000),
  notifications: boolSetting(true),
  statusBar: boolSetting(true),
  includeByok: boolSetting(true),
  bannerColor: enumSetting('purple', ['purple', 'gold', 'teal', 'rose', 'graphite']),
  bannerVivid: boolSetting(false),
} satisfies SettingSchema

const SETTING_KEYS = Object.keys(SETTINGS_SCHEMA) as (keyof Settings)[]

/** Builds a full Settings object from the schema keys, keeping the one runtime cast in one place. */
const settingsFrom = (get: (key: keyof Settings) => unknown): Settings =>
  Object.fromEntries(SETTING_KEYS.map((key) => [key, get(key)])) as unknown as Settings

export const DEFAULT_SETTINGS: Settings = settingsFrom((key) => SETTINGS_SCHEMA[key].default)

// Plain-English reasons for the failures a person can actually act on.
function describeError(e: unknown): string {
  if (!(e instanceof OpenRouterError)) return 'Something went wrong talking to OpenRouter.'
  switch (e.code) {
    case 'unauthorized':
      return 'OpenRouter rejected this key. It may be mistyped or revoked.'
    case 'forbidden':
      return "This key isn't allowed to read account data. Use a management key."
    case 'rate_limited':
      return 'OpenRouter is rate limiting requests. Try again in a minute.'
    case 'server':
      return 'OpenRouter had a problem on its side. Try again shortly.'
    case 'network':
      return "Can't reach OpenRouter. Check your internet connection."
    default:
      return 'OpenRouter sent an unexpected response.'
  }
}

const isAuthProblem = (e: unknown): boolean => e instanceof OpenRouterError && (e.code === 'unauthorized' || e.code === 'forbidden')

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'error')
const errCode = (e: unknown, cls: typeof OpenRouterError | typeof DeepSeekError): string => (e instanceof cls ? e.code : 'error')

const clampNumber = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

/** Coerces one raw value using its schema entry: wrong type or out of range becomes `fallback`. */
function coerceSetting<K extends keyof Settings>(key: K, raw: unknown, fallback: Settings[K]): Settings[K] {
  const spec = SETTINGS_SCHEMA[key]
  switch (spec.kind) {
    case 'number': {
      const n = clampNumber(raw, spec.min, spec.max, fallback as number)
      return (spec.integer ? Math.round(n) : n) as Settings[K]
    }
    case 'boolean':
      return (typeof raw === 'boolean' ? raw : fallback) as Settings[K]
    case 'enum':
      return (spec.values.includes(raw as BannerColor) ? raw : fallback) as Settings[K]
  }
}

const usd = (n: number): string => `$${n.toFixed(2)}`
/** A restart re-reads an account only when its last reading is older than this, so a quick restart is cheap. */
const STARTUP_STALE_MS = 60_000
const staleAtStartup = (at: number | null): boolean => at === null || Date.now() - at > STARTUP_STALE_MS

export default function activate(orca: OrcaWorkerApi): void {
  // Background work nobody awaits: a rejection here would crash the worker, so log it instead.
  const detach = (p: Promise<unknown>): void => {
    p.catch((e) => orca.log(`background task failed: ${errText(e)}`))
  }

  let timer: ReturnType<typeof setInterval> | null = null

  // The registry fixes each key's shape, so the only unchecked step is storage's own JSON boundary.
  const store = {
    async get<K extends StoreKey>(key: K, fallback?: StoreShape[K]): Promise<StoreShape[K]> {
      const value = await orca.storage.get(key)
      if (value == null) return fallback === undefined ? (STORE[key].empty() as StoreShape[K]) : fallback
      return value as StoreShape[K]
    },
    /** The stored value, or null when nothing is stored yet (before the registry's default). */
    async raw<K extends StoreKey>(key: K): Promise<StoreShape[K] | null> {
      return (await orca.storage.get(key)) as StoreShape[K] | null
    },
    set<K extends StoreKey>(key: K, value: StoreShape[K]): Promise<void> {
      return orca.storage.set(key, value as unknown as JsonValue)
    },
    delete(key: StoreKey): Promise<void> {
      return orca.storage.delete(key)
    },
  }

  async function wipe(keys: readonly StoreKey[]): Promise<void> {
    for (const k of keys) await store.delete(k)
  }
  const wipeCaches = (): Promise<void> => wipe(CACHE_KEYS)
  const wipeAccount = (): Promise<void> => wipe(ACCOUNT_KEYS)

  // Runs queued work one task at a time: each waits for the one before it, and a failure is kept
  // from breaking the chain for whatever comes next. Each caller gets its own queue.
  function serialise(): <T>(work: () => Promise<T>) => Promise<T> {
    let queue: Promise<unknown> = Promise.resolve()
    return <T>(work: () => Promise<T>): Promise<T> => {
      const run = queue.then(work)
      queue = run.catch(() => undefined)
      return run
    }
  }

  async function status(): Promise<Status> {
    const meta = await store.get('meta')
    return {
      configured: (await orca.secrets.get(MGMT_KEY)) !== null,
      keyLabel: await store.get('keyLabel'),
      refreshing: refreshing !== null,
      lastRefreshAt: meta.lastRefreshAt,
      lastError: meta.lastError,
    }
  }

  async function postStatus(): Promise<void> {
    orca.panels.post('status.changed', await status())
  }

  // The panel re-reads its report when this arrives; `at` lets it ignore an event older than its data.
  function notifyReportChanged(): void {
    orca.panels.post('report.changed', { at: Date.now() })
  }

  async function readSettings(): Promise<Settings> {
    const raw = (await orca.settings.get()) as Record<string, unknown>
    return settingsFrom((key) => coerceSetting(key, raw[key], DEFAULT_SETTINGS[key]))
  }

  // The status bar holds one item; the manifest declares its id, so it is never repeated per call.
  type StatusBarUpdate = { text?: string; tone?: 'neutral' | 'warning' | 'danger'; tooltip?: string; visible?: boolean }
  async function postStatusBar(update: StatusBarUpdate): Promise<void> {
    await orca.host.call('statusBar.update', { id: 'balance', ...update })
  }

  async function updateStatusBar(): Promise<void> {
    const settings = await readSettings()
    if (!settings.statusBar) {
      await postStatusBar({ visible: false })
      return
    }
    const cache = await store.get('cache')
    if (!(await orca.secrets.get(MGMT_KEY))) {
      await postStatusBar({ text: 'OpenRouter: set up', tone: 'neutral', visible: true })
      return
    }
    const meta = await store.get('meta')
    if (meta.authFailed) {
      await postStatusBar({
        text: 'OpenRouter: key rejected',
        tone: 'danger',
        tooltip: 'OpenRouter rejected the stored key. Open the OpenRouter Usage panel, Settings tab, to replace it.',
        visible: true,
      })
      return
    }
    if (!cache.credits) {
      await postStatusBar({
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
    const ds = await deepSeekView()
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
    await postStatusBar({
      text: `${usd(spent)} today`,
      tone,
      // Orca shows tooltips on one line, so the accounts are separated rather than stacked.
      tooltip: lines.join(' | '),
      visible: true,
    })
  }

  // A failed notification is logged and treated as shown: retrying it on every poll would only spam.
  async function notify(params: { title: string; body: string }): Promise<void> {
    try {
      await orca.host.call('notifications.show', params)
    } catch (e) {
      orca.log(`notification failed: ${errText(e)}`)
    }
  }

  // One notification per threshold crossing, not one per poll.
  async function checkAlerts(): Promise<void> {
    const cache = await store.get('cache')
    if (!cache.credits) return
    const alerts = await store.get('alerts')
    const next = { ...alerts }
    const remaining = cache.credits.totalCredits - cache.credits.totalUsage
    const settings = await readSettings()
    const low = settings.lowBalanceUsd
    if (low > 0 && remaining < low) {
      if (!alerts.lowFired) {
        next.lowFired = true
        if (settings.notifications) await notify({
          title: 'OpenRouter credits low',
          body: `${usd(remaining)} left (alert threshold ${usd(low)}).`,
        })
      }
    } else {
      next.lowFired = false
    }
    const budget = settings.dailyBudgetUsd
    const today = todaySpend(cache.keys, settings.includeByok)
    const day = utcDay(Date.now())
    if (budget > 0 && today > budget && alerts.budgetFiredDate !== day) {
      next.budgetFiredDate = day
      if (settings.notifications) await notify({
        title: 'OpenRouter daily budget passed',
        body: `${usd(today)} spent today (budget ${usd(budget)}).`,
      })
    }
    const monthly = settings.monthlyBudgetUsd > 0 ? await currentReport('all', 'cost') : null
    const overMonthly = monthly && Math.max(monthly.tiles.monthToDate, monthly.tiles.monthProjected ?? 0) > settings.monthlyBudgetUsd
    if (overMonthly) {
      const month = day.slice(0, 7)
      if (alerts.monthlyFiredMonth !== month) {
        next.monthlyFiredMonth = month
        if (settings.notifications) await notify({
          title: 'OpenRouter monthly budget warning',
          body: `${usd(monthly.tiles.monthToDate)} spent this UTC month${monthly.tiles.monthProjected === null ? '' : `; projected ${usd(monthly.tiles.monthProjected)}`} (budget ${usd(settings.monthlyBudgetUsd)}).`,
        })
      }
    } else next.monthlyFiredMonth = null
    if (next.lowFired !== alerts.lowFired || next.budgetFiredDate !== alerts.budgetFiredDate || next.monthlyFiredMonth !== alerts.monthlyFiredMonth) {
      await store.set('alerts', next)
    }
  }

  // The same low-balance threshold as OpenRouter, for a DeepSeek balance in dollars, plus "used up".
  async function checkDeepSeekAlert(): Promise<void> {
    const ds = await deepSeekView()
    if (!ds || ds.authFailed) return
    const settings = await readSettings()
    const usdBal = ds.balances.find((b) => b.currency === 'USD')
    const empty = ds.available === false
    const low = usdBal != null && settings.lowBalanceUsd > 0 && usdBal.total < settings.lowBalanceUsd
    const alerts = await store.get('alerts')
    if (empty || low) {
      if (alerts.dsLowFired) return
      await store.set('alerts', { ...alerts, dsLowFired: true })
      if (settings.notifications) {
        await notify({
          title: empty ? 'DeepSeek balance used up' : 'DeepSeek balance low',
          body: empty || !usdBal ? 'Top up to keep using the API.' : `${usd(usdBal.total)} left (alert threshold ${usd(settings.lowBalanceUsd)}).`,
        })
      }
    } else if (alerts.dsLowFired) {
      await store.set('alerts', { ...alerts, dsLowFired: false })
    }
  }

  // Per-key activity (for the Keys tab's 7d/30d). A key is refetched only when its usage changed or
  // the UTC day rolled over; failures keep the previous rows and never fail the refresh. Network only:
  // the caller stores the result once it knows the refresh is still current.
  async function fetchKeyRows(
    client: ReturnType<typeof createClient>,
    keys: KeyInfo[],
    now: number,
  ): Promise<{ rows: Record<string, DayRow[]>; fetched: KeyFetch }> {
    const day = utcDay(now)
    const [rows, fetched] = await Promise.all([store.get('keyRows'), store.get('keyFetch')])
    const live = new Set(keys.map((k) => k.hash))
    for (const h of Object.keys(rows)) if (!live.has(h)) delete rows[h]
    for (const h of Object.keys(fetched)) if (!live.has(h)) delete fetched[h]
    const due = keys.filter(
      (k) => keyMayHaveRecentActivity(k, now) && (fetched[k.hash]?.usage !== k.usage + (k.byokUsage ?? 0) || fetched[k.hash]?.day !== day),
    )
    for (let i = 0; i < due.length; i += 3) {
      await Promise.all(
        due.slice(i, i + 3).map(async (k) => {
          try {
            rows[k.hash] = pruneRows(mergeDays(rows[k.hash] ?? [], normalizeActivity(await getKeyActivity(client, k.hash))), now)
            fetched[k.hash] = { usage: k.usage + (k.byokUsage ?? 0), day }
          } catch (e) {
            orca.log(`key activity failed: ${errCode(e, OpenRouterError)}`)
          }
        }),
      )
    }
    return { rows, fetched }
  }

  async function currentReport(range: Range, measure: Measure, given?: Settings): Promise<Report | null> {
    const [cache, meta, agents, rows, keyRows, snapshots, settings] = await Promise.all([
      store.get('cache'),
      store.get('meta'),
      store.get('keyAgents'),
      store.get('rows'),
      store.get('keyRows'),
      store.get('snapshots'),
      given ?? readSettings(),
    ])
    if (!cache.credits) return null
    const report = buildReport({
      rows,
      keys: cache.keys,
      keyRows,
      credits: cache.credits,
      snapshots,
      now: Date.now(),
      range,
      measure,
      includeByok: settings.includeByok,
      monthlyBudgetUsd: settings.monthlyBudgetUsd,
      stale: meta.lastError ? { since: meta.errorSince ?? Date.now(), error: meta.lastError } : null,
    })
    for (const k of report.keys) k.agent = agents[k.hash] ?? null
    return report
  }

  // Bumped whenever the key is saved or cleared. A refresh that started under an older value is
  // discarded instead of written, so a swapped or removed key never gets the old account's data back.
  let epoch = 0

  async function doRefresh(myEpoch: number): Promise<RefreshResult> {
    const key = await orca.secrets.get(MGMT_KEY)
    if (!key) return { ok: false as const, error: 'No management key configured.' }
    const meta = await store.get('meta')
    const superseded = (): boolean => epoch !== myEpoch
    const changedMsg: RefreshResult = { ok: false as const, error: 'The key changed during the refresh.' }
    let outcome: RefreshResult
    try {
      const client = createClient({ key })
      // /activity without a date returns all 30 completed days in one call.
      const [credits, rawKeys, rawRows] = await Promise.all([getCredits(client), listKeys(client), getActivity(client)])
      const now = Date.now()
      const keys = normalizeKeys(rawKeys)
      const keyData = await fetchKeyRows(client, keys, now)
      if (superseded()) return changedMsg
      const [storedRows, storedSnapshots] = await Promise.all([store.get('rows'), store.get('snapshots')])
      const rows = pruneRows(mergeDays(storedRows, normalizeActivity(rawRows)), now)
      const snapshots = addSnapshot(storedSnapshots, {
        t: now,
        totalUsage: credits.totalUsage,
        totalCredits: credits.totalCredits,
      })
      await store.set('rows', rows)
      await store.set('snapshots', snapshots)
      await store.set('cache', { credits, keys })
      await store.set('keyRows', keyData.rows)
      await store.set('keyFetch', keyData.fetched)
      await store.set('meta', { lastRefreshAt: now, lastError: null, errorSince: null, authFailed: false })
      // The key changed while we were writing: take it all back rather than leave the old account's data.
      if (superseded()) {
        await wipeCaches()
        return changedMsg
      }
      outcome = { ok: true as const }
    } catch (e) {
      const error = describeError(e)
      orca.log(`refresh failed: ${errCode(e, OpenRouterError)}`)
      if (superseded()) return changedMsg
      await store.set('meta', { ...meta, lastError: error, errorSince: meta.errorSince ?? Date.now(), authFailed: isAuthProblem(e) })
      outcome = { ok: false as const, error }
    }
    // Side effects can fail (notifications, status bar) without making the refresh itself a failure.
    try {
      if (outcome.ok && (await store.raw('keyLabel')) == null) {
        const label = await getKeyMeta(createClient({ key })).catch(() => null)
        if (label) await store.set('keyLabel', label.label)
      }
      await refreshDeepSeek()
      await updateStatusBar()
      if (outcome.ok) await checkAlerts()
      await checkDeepSeekAlert()
    } catch (e) {
      orca.log(`post-refresh step failed: ${errText(e)}`)
    }
    return outcome
  }

  // Refreshes share one in-flight run, except after the key changed: that one waits for the old run
  // (which will discard its result) and then starts afresh.
  let refreshing: Promise<RefreshResult> | null = null
  let refreshEpoch = -1
  function refresh(): Promise<RefreshResult> {
    if (refreshing && refreshEpoch === epoch) return refreshing
    const previous = refreshing
    const startedAt = epoch
    refreshEpoch = startedAt
    const mine: Promise<RefreshResult> = (async () => {
      if (previous) await previous.catch(() => undefined)
      return doRefresh(startedAt)
    })().finally(async () => {
      if (refreshing === mine) refreshing = null
      try {
        notifyReportChanged()
        await postStatus()
      } catch (e) {
        orca.log(`could not notify the panel: ${errText(e)}`)
      }
    })
    refreshing = mine
    detach(postStatus())
    return mine
  }

  // One background cycle refreshes whichever accounts are configured. With an OpenRouter key,
  // doRefresh re-reads DeepSeek once as its post-step, so a cycle never reads DeepSeek twice.
  async function refreshConfigured(): Promise<void> {
    if (await orca.secrets.get(MGMT_KEY)) {
      await refresh()
      return
    }
    if (!(await orca.secrets.get(DS_KEY))) return
    // DeepSeek on its own: refreshDeepSeek only stores the reading, so do the rest of the cycle here.
    // A failing side effect (status bar, alert) is logged, as in doRefresh, and must not skip the
    // panel notification: the balance in storage may already be newer than what the panel shows.
    try {
      await refreshDeepSeek()
      await updateStatusBar()
      await checkDeepSeekAlert()
    } catch (e) {
      orca.log(`post-refresh step failed: ${errText(e)}`)
    }
    try {
      notifyReportChanged()
      await postStatus()
    } catch (e) {
      orca.log(`could not notify the panel: ${errText(e)}`)
    }
  }

  async function reschedule(): Promise<void> {
    const minutes = (await readSettings()).refreshMinutes
    // Clear only after the await, so concurrent calls cannot each leave a timer behind.
    if (timer) clearInterval(timer)
    const handle = setInterval(() => {
      detach(refreshConfigured())
    }, minutes * 60_000)
    // Don't hold the process open on the timer alone (the host keeps the worker alive).
    ;(handle as unknown as { unref?: () => void }).unref?.()
    timer = handle
  }

  // ---- optional DeepSeek account: balance only; its failures never fail the OpenRouter refresh ----
  // Accounts tracked before daily records existed get them rebuilt from the readings kept.
  async function dsDaysOrRebuild(snaps: DeepSeekSnapshot[]): Promise<DsDays> {
    return (await store.raw('dsDays')) ?? daysFromSnapshots(snaps)
  }

  // Serialize account operations so overlapping refreshes cannot double-count a balance change,
  // and a refresh cannot restore data after a key has been removed or replaced.
  const withDeepSeekLock = serialise()

  function refreshDeepSeek(): Promise<void> {
    return withDeepSeekLock(async () => {
      const key = await orca.secrets.get(DS_KEY)
      if (!key) return
      try {
        const account = await getBalance(key)
        const now = Date.now()
        const before = await store.get('dsSnapshots')
        let days = await dsDaysOrRebuild(before)
        for (const b of account.balances) days = addToDays(days, [...before].reverse().find((s) => s.currency === b.currency), { t: now, currency: b.currency, total: b.total })
        await store.set('dsCache', { ...account, at: now })
        await store.set('dsSnapshots', addSnapshots(before, account, now))
        await store.set('dsDays', days)
        await store.set('dsMeta', EMPTY_DS_META)
      } catch (e) {
        orca.log(`deepseek refresh failed: ${errCode(e, DeepSeekError)}`)
        await store.set('dsMeta', { error: describeDeepSeekError(e), authFailed: e instanceof DeepSeekError && e.code === 'unauthorized' })
      }
    })
  }

  async function deepSeekView(): Promise<DeepSeekView | null> {
    const [key, snaps] = await Promise.all([orca.secrets.get(DS_KEY), store.get('dsSnapshots')])
    if (!key) return null
    const [cache, meta, days, label] = await Promise.all([
      store.get('dsCache'),
      store.get('dsMeta'),
      dsDaysOrRebuild(snaps),
      store.get('dsLabel'),
    ])
    const now = Date.now()
    return {
      label,
      available: cache ? cache.available : null,
      balances: (cache?.balances ?? []).map((b) => {
        const burn = burnPerDay(snaps, b.currency, now)
        const midnight = startOfDay(utcDay(now))
        return { ...b, burnPerDay: burn, daysLeft: burn && burn > 0 ? b.total / burn : null, spentToday: spentSince(snaps, b.currency, midnight), history: balanceHistory(snaps, b.currency), stats: dsStats(days, b.currency, now, b.total, burn, burn && burn > 0 ? b.total / burn : null) }
      }),
      updatedAt: cache ? cache.at : null,
      error: meta.error,
      authFailed: meta.authFailed,
    }
  }

  orca.panels.handle('deepseek.get', () => deepSeekView())

  orca.panels.handle('deepseek.save', ({ apiKey }) => withDeepSeekLock(async () => {
    const key = String(apiKey ?? '').trim()
    if (!key || /\s/.test(key)) return { ok: false as const, error: 'Enter your DeepSeek API key.' }
    let account: DeepSeekAccount
    try {
      account = await getBalance(key)
    } catch (e) {
      return { ok: false as const, error: describeDeepSeekError(e) }
    }
    const previous = await orca.secrets.get(DS_KEY)
    // Reconnecting the same key must retain the balance history and estimates.
    if (previous === key) {
      return { ok: true as const, label: await store.get('dsLabel', maskKey(key)) }
    }
    await orca.secrets.set(DS_KEY, key)
    await wipe(DS_STORE)
    const now = Date.now()
    const label = maskKey(key)
    await store.set('dsLabel', label)
    await store.set('dsCache', { ...account, at: now })
    await store.set('dsSnapshots', addSnapshots([], account, now))
    await store.set('dsDays', daysFromSnapshots(account.balances.map((b) => ({ t: now, currency: b.currency, total: b.total }))))
    await store.set('dsMeta', EMPTY_DS_META)
    notifyReportChanged()
    detach(updateStatusBar())
    return { ok: true as const, label }
  }))

  orca.panels.handle('deepseek.test', async () => {
    if (!(await orca.secrets.get(DS_KEY))) return { ok: false as const, error: 'No DeepSeek key saved.' }
    await refreshDeepSeek()
    detach(updateStatusBar())
    const meta = await store.get('dsMeta')
    return meta.error ? { ok: false as const, error: meta.error } : { ok: true as const }
  })

  orca.panels.handle('deepseek.clear', () => withDeepSeekLock(async () => {
    await orca.secrets.delete(DS_KEY)
    await wipe(DS_STORE)
    notifyReportChanged()
    detach(updateStatusBar())
    return { ok: true as const }
  }))

  orca.panels.handle('status.get', () => status())

  // Verifies a management key; the label OpenRouter reports is masked, so it is safe to show.
  async function verifyKey(key: string): Promise<{ ok: true; label: string } | { ok: false; error: string }> {
    try {
      const client = createClient({ key })
      const meta = await getKeyMeta(client)
      if (!meta.isManagement) {
        return { ok: false, error: 'That key is not a management key. Create one under OpenRouter Settings → Management Keys.' }
      }
      await getCredits(client)
      return { ok: true, label: meta.label }
    } catch (e) {
      return { ok: false, error: describeError(e) }
    }
  }

  orca.panels.handle('keys.save', async ({ mgmtKey }) => {
    const mgmt = mgmtKey.trim()
    if (!mgmt || /\s/.test(mgmt)) return { ok: false as const, error: 'Enter the management key.' }
    const verified = await verifyKey(mgmt)
    if (!verified.ok) return verified
    const previous = await orca.secrets.get(MGMT_KEY)
    try {
      await orca.secrets.set(MGMT_KEY, mgmt)
    } catch {
      return {
        ok: false as const,
        error: "Couldn't store the key: Orca has no secure key store here. On Linux, install a keyring service such as gnome-keyring, then try again.",
      }
    }
    epoch++
    // A different key may belong to another account: its numbers must not mix with the old ones.
    if (previous !== null && previous !== mgmt) {
      await wipeCaches()
      await wipeAccount()
    }
    await store.set('keyLabel', verified.label)
    await store.set('meta', EMPTY_META)
    await refresh()
    await reschedule()
    return verified
  })

  orca.panels.handle('connection.test', async () => {
    const key = await orca.secrets.get(MGMT_KEY)
    if (!key) return { ok: false as const, error: 'No management key configured.' }
    const verified = await verifyKey(key)
    if (verified.ok) await store.set('keyLabel', verified.label)
    return verified
  })

  orca.panels.handle('keys.clear', async () => {
    epoch++
    await orca.secrets.delete(MGMT_KEY)
    await wipeCaches()
    await wipeAccount()
    await updateStatusBar()
    await postStatus()
    notifyReportChanged()
    return { ok: true as const }
  })

  orca.panels.handle('settings.get', () => readSettings())

  async function applySettings(patch: Partial<Settings>): Promise<Settings> {
    const current = await readSettings()
    // Only keys the patch actually mentions are coerced; absent ones keep their current value.
    const next = settingsFrom((key) =>
      patch[key] === undefined ? current[key] : coerceSetting(key, patch[key], current[key]),
    )
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => next[k] !== current[k])
    for (const k of changed) await orca.settings.set(k, next[k])
    // Alerts re-arm only when a threshold they depend on changed.
    if (changed.some((k) => ['lowBalanceUsd', 'dailyBudgetUsd', 'monthlyBudgetUsd'].includes(k))) {
      const alerts = await store.get('alerts')
      if (changed.includes('lowBalanceUsd')) { alerts.lowFired = false; alerts.dsLowFired = false }
      if (changed.includes('dailyBudgetUsd')) alerts.budgetFiredDate = null
      if (changed.includes('monthlyBudgetUsd')) alerts.monthlyFiredMonth = null
      await store.set('alerts', alerts)
    }
    if (changed.length > 0) {
      await updateStatusBar()
      if (changed.includes('refreshMinutes')) await reschedule()
      notifyReportChanged()
    }
    return next
  }

  // Changes apply one at a time, so two quick edits cannot overwrite each other's fields.
  const withSettingsLock = serialise()
  orca.panels.handle('settings.set', (patch) => withSettingsLock(() => applySettings(patch)))

  // The person's own label for which agent or app uses a key. OpenRouter has no per-session data, so
  // this is how spend can be grouped by agent. Labels live in storage and go when the key is wiped.
  orca.panels.handle('key.setAgent', async ({ hash, agent }) => {
    if (typeof hash !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(hash)) {
      throw Object.assign(new Error('Invalid key.'), { code: 'invalid_params' })
    }
    const label = typeof agent === 'string' ? agent.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
    const all = await store.get('keyAgents')
    if (label) all[hash] = label
    else delete all[hash]
    await store.set('keyAgents', all)
    notifyReportChanged()
    return { ok: true as const, agent: label || null }
  })

  orca.panels.handle('report.get', ({ range, measure }) => currentReport(range, measure))

  orca.panels.handle('export.csv', async ({ range, kind }) => {
    if (!['7d', '30d', 'all'].includes(range) || !['daily', 'models', 'keys'].includes(kind)) {
      throw Object.assign(new Error('Invalid export range or kind.'), { code: 'invalid_params' })
    }
    const settings = await readSettings()
    const report = await currentReport(range, 'cost', settings)
    if (!report) throw new Error('No usage data to export. Connect and refresh first.')
    return reportCsv(report, kind, settings.includeByok)
  })

  orca.panels.handle('refresh', () => refresh())

  orca.settings.onDidChange(({ key }) => {
    if (key === 'refreshMinutes') detach(reschedule())
    else detach(updateStatusBar())
  })

  detach(updateStatusBar())
  detach(reschedule())
  // Refresh on start so the status bar is current, but only when the cache is older than a minute.
  detach(store.get('meta').then(async (meta) => {
    if (await orca.secrets.get(MGMT_KEY)) {
      if (staleAtStartup(meta.lastRefreshAt)) await refresh()
      return
    }
    // A DeepSeek-only setup still gets a first reading, with the same freshness guard.
    if (!(await orca.secrets.get(DS_KEY))) return
    const ds = await store.get('dsCache')
    if (staleAtStartup(ds?.at ?? null)) await refreshConfigured()
  }))
}
