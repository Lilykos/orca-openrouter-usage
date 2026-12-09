// The plugin's worker: owns the API keys, the network, the cache and the alerts. The panel only
// asks it for finished reports (src/protocol.ts) and never sees a key.
import type { JsonValue } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import type { DayRow, DeepSeekView, KeyInfo, Measure, Range, Report, Settings, Status, Tiles } from './protocol'
import { OpenRouterError, createClient, getActivity, getCredits, getKeyActivity, getKeyMeta, listKeys } from './core/openrouter'
import { buildMonthTiles, buildReport, keyMayHaveRecentActivity, normalizeActivity, normalizeKeys, todaySpend } from './core/report'
import { addSnapshot, mergeDays, pruneRows, type Snapshot } from './core/history'
import { startOfDay, utcDay } from './core/dates'
import { addSnapshots, addToDays, balanceHistory, burnPerDay, daysFromSnapshots, dsStats, spentSince, describeDeepSeekError, getBalance, maskKey, DeepSeekError, type DeepSeekAccount, type DeepSeekSnapshot, type DsDays } from './core/deepseek'
import { reportCsv } from './core/csv'
import { errText } from './core/errors'
import { AlertService, type AlertState } from './services/alerts'
import { CycleView } from './services/cycle'
import { RefreshCoordinator, type RefreshResult } from './services/refresh'
import { SettingsService } from './services/settings'
import { StatusBarPresenter } from './services/status-bar'

export { SETTINGS_SCHEMA, DEFAULT_SETTINGS } from './services/settings'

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
type DsMeta = { error: string | null; authFailed: boolean }
type DsCache = DeepSeekAccount & { at: number }
type KeyFetch = Record<string, { usage: number; day: string }>

const EMPTY_CACHE: Cache = { credits: null, keys: [] }
const EMPTY_META: Meta = { lastRefreshAt: null, lastError: null, errorSince: null }
const EMPTY_ALERTS: AlertState = { lowFired: false, budgetFiredDate: null, monthlyFiredMonth: null }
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
  alerts: AlertState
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

const errCode = (e: unknown, cls: typeof OpenRouterError | typeof DeepSeekError): string => (e instanceof cls ? e.code : 'error')

export default function activate(orca: OrcaWorkerApi): void {
  // Background work nobody awaits: a rejection here would crash the worker, so log it instead.
  const detach = (p: Promise<unknown>): void => {
    p.catch((e) => orca.log(`background task failed: ${errText(e)}`))
  }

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
      refreshing: refreshes.isRefreshing(),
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

  // A failed notification is logged and treated as shown: retrying it on every poll would only spam.
  async function notify(params: { title: string; body: string }): Promise<void> {
    try {
      await orca.host.call('notifications.show', params)
    } catch (e) {
      orca.log(`notification failed: ${errText(e)}`)
    }
  }

  // The DeepSeek view is read once per refresh cycle (status bar, then its alert) and afresh outside.
  const dsView = new CycleView<DeepSeekView | null>(() => deepSeekView())

  const readSettings = (): Promise<Settings> => settings.read()

  const statusBar = new StatusBarPresenter({
    settings: readSettings,
    cache: () => store.get('cache'),
    meta: () => store.get('meta'),
    hasManagementKey: async () => (await orca.secrets.get(MGMT_KEY)) !== null,
    deepSeekView: () => dsView.read(),
    // The status bar holds one item; the manifest declares its id, so it is never repeated per call.
    post: async (update) => { await orca.host.call('statusBar.update', { id: 'balance', ...update }) },
  })

  // The two month tiles the budget alert reads, without loading the whole report's storage keys.
  async function monthTiles(settings: Settings): Promise<Pick<Tiles, 'monthToDate' | 'monthProjected'> | null> {
    const [cache, rows] = await Promise.all([store.get('cache'), store.get('rows')])
    return cache.credits ? buildMonthTiles({ rows, keys: cache.keys, now: Date.now(), includeByok: settings.includeByok }) : null
  }

  const alerts = new AlertService({
    settings: readSettings,
    cache: () => store.get('cache'),
    alerts: () => store.get('alerts'),
    saveAlerts: (next) => store.set('alerts', next),
    notify: (title, body) => notify({ title, body }),
    monthTiles,
    deepSeek: () => dsView.read(),
  })

  // The person's settings: one schema table, one side-effect path, and no double apply from the
  // host's echo of our own write (see SettingsService).
  const settings = new SettingsService({
    readRaw: async () => (await orca.settings.get()) as Record<string, unknown>,
    write: (key, value) => orca.settings.set(key, value),
    rearmAlerts: (changed) => alerts.rearm(changed),
    updateStatusBar: () => statusBar.update(),
    reschedule: () => refreshes.reschedule(),
    notifyReportChanged,
    externalChange: (key) => {
      if (key === 'refreshMinutes') detach(refreshes.reschedule())
      else detach(statusBar.update())
    },
    detach,
  })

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

  async function doRefresh(superseded: () => boolean): Promise<RefreshResult> {
    const key = await orca.secrets.get(MGMT_KEY)
    if (!key) return { ok: false as const, error: 'No management key configured.' }
    const meta = await store.get('meta')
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
      await dsView.cycle(async () => {
        if (outcome.ok && (await store.raw('keyLabel')) == null) {
          const label = await getKeyMeta(createClient({ key })).catch(() => null)
          if (label) await store.set('keyLabel', label.label)
        }
        await refreshDeepSeek()
        // An out-of-cycle update may have cached the balance read before this refresh.
        dsView.clear()
        await statusBar.update()
        if (outcome.ok) await alerts.checkOpenRouter()
        await alerts.checkDeepSeek()
      })
    } catch (e) {
      orca.log(`post-refresh step failed: ${errText(e)}`)
    }
    return outcome
  }

  // The refresh loop: one in-flight run per key epoch, the background timer and the startup read.
  const refreshes = new RefreshCoordinator({
    hasOpenRouter: async () => (await orca.secrets.get(MGMT_KEY)) !== null,
    hasDeepSeek: async () => (await orca.secrets.get(DS_KEY)) !== null,
    refreshOpenRouter: (superseded) => doRefresh(superseded),
    refreshDeepSeekCycle: () => dsView.cycle(async () => {
      await refreshDeepSeek()
      // An out-of-cycle update may have cached the balance read before this refresh.
      dsView.clear()
      await statusBar.update()
      await alerts.checkDeepSeek()
    }),
    notifyReportChanged,
    postStatus,
    intervalMinutes: async () => (await readSettings()).refreshMinutes,
    openRouterReadAt: async () => (await store.get('meta')).lastRefreshAt,
    deepSeekReadAt: async () => (await store.get('dsCache'))?.at ?? null,
    detach,
    log: (message) => orca.log(message),
  })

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
    detach(statusBar.update())
    return { ok: true as const, label }
  }))

  orca.panels.handle('deepseek.test', async () => {
    if (!(await orca.secrets.get(DS_KEY))) return { ok: false as const, error: 'No DeepSeek key saved.' }
    await refreshDeepSeek()
    detach(statusBar.update())
    const meta = await store.get('dsMeta')
    return meta.error ? { ok: false as const, error: meta.error } : { ok: true as const }
  })

  orca.panels.handle('deepseek.clear', () => withDeepSeekLock(async () => {
    await orca.secrets.delete(DS_KEY)
    await wipe(DS_STORE)
    notifyReportChanged()
    detach(statusBar.update())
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
    refreshes.invalidate()
    // A different key may belong to another account: its numbers must not mix with the old ones.
    if (previous !== null && previous !== mgmt) {
      await wipeCaches()
      await wipeAccount()
    }
    await store.set('keyLabel', verified.label)
    await store.set('meta', EMPTY_META)
    await refreshes.refresh()
    await refreshes.reschedule()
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
    refreshes.invalidate()
    await orca.secrets.delete(MGMT_KEY)
    await wipeCaches()
    await wipeAccount()
    await statusBar.update()
    await postStatus()
    notifyReportChanged()
    return { ok: true as const }
  })

  orca.panels.handle('settings.get', () => readSettings())

  // Changes apply one at a time, so two quick edits cannot overwrite each other's fields.
  const withSettingsLock = serialise()
  orca.panels.handle('settings.set', (patch) => withSettingsLock(() => settings.apply(patch)))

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

  orca.panels.handle('refresh', () => refreshes.refresh())

  orca.settings.onDidChange(({ key }) => settings.onChange(key as keyof Settings))

  detach(statusBar.update())
  detach(refreshes.reschedule())
  // Refresh on start so the status bar is current, but only when the cache is older than a minute.
  detach(refreshes.startup())
}
