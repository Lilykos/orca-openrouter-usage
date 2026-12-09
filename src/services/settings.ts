// The worker's settings: the one schema table, and the service that reads, clamps and applies it.
// Applying a patch writes only the fields that changed and runs its side effects once; the host's
// echo of our own write comes back through `onChange` and is ignored there instead of applying twice.
import type { JsonValue } from 'orca'
import type { BannerColor, Settings } from '../protocol'

/**
 * The one description of every user setting: its default and the values it accepts.
 *
 * `read` and `apply` both walk this table, so a bound or default lives here once and cannot drift
 * between the two. `orca-plugin.json` cannot import TypeScript, so the manifest keeps its own copy;
 * `worker.test.ts` compares the two and fails on any drift. Adding a setting means: add it to
 * `Settings` (src/protocol.ts), add it here, then add it to the manifest.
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

/** The settings a threshold alert re-arms on. */
export const THRESHOLD_SETTINGS: readonly (keyof Settings)[] = ['lowBalanceUsd', 'dailyBudgetUsd', 'monthlyBudgetUsd']

/** Builds a full Settings object from the schema keys, keeping the one runtime cast in one place. */
const settingsFrom = (get: (key: keyof Settings) => unknown): Settings =>
  Object.fromEntries(SETTING_KEYS.map((key) => [key, get(key)])) as unknown as Settings

export const DEFAULT_SETTINGS: Settings = settingsFrom((key) => SETTINGS_SCHEMA[key].default)

const clampNumber = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback

/** Coerces one raw value using its schema entry: wrong type or out of range becomes `fallback`. */
export function coerceSetting<K extends keyof Settings>(key: K, raw: unknown, fallback: Settings[K]): Settings[K] {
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

/** What the settings service needs from the worker; every host touch stays in the worker. */
export type SettingsServiceDeps = {
  /** Every stored setting, as the host returns it, before the schema's defaults and clamps. */
  readRaw(): Promise<Record<string, unknown>>
  write(key: keyof Settings, value: JsonValue): Promise<void>
  /** Alerts re-arm only for the thresholds that changed. */
  rearmAlerts(changed: readonly (keyof Settings)[]): Promise<void>
  updateStatusBar(): Promise<void>
  reschedule(): Promise<void>
  notifyReportChanged(): void
  /** A setting someone else changed: the person in Settings, or another panel. */
  externalChange(key: keyof Settings): void
  detach(work: Promise<unknown>): void
}

/**
 * Reads and applies the person's settings. `written` holds each value this worker last stored, so
 * the change event the host emits for that write can be told apart from a change made elsewhere.
 */
export class SettingsService {
  private readonly written = new Map<string, string>()

  constructor(private readonly deps: SettingsServiceDeps) {}

  async read(): Promise<Settings> {
    const raw = await this.deps.readRaw()
    return settingsFrom((key) => coerceSetting(key, raw[key], DEFAULT_SETTINGS[key]))
  }

  /** The host changed one setting: apply it, unless the change is this service's own echo. */
  onChange(key: keyof Settings): void {
    this.deps.detach(this.external(key))
  }

  private async external(key: keyof Settings): Promise<void> {
    const expected = this.written.get(key)
    if (expected !== undefined) {
      this.written.delete(key)
      // Our own write reads back as written; anything else is someone else's, and applies.
      if (JSON.stringify((await this.deps.readRaw())[key]) === expected) return
    }
    this.deps.externalChange(key)
  }

  /** Validates a patch against the schema, writes only what changed, then runs its side effects once. */
  async apply(patch: Partial<Settings>): Promise<Settings> {
    const current = await this.read()
    // Only keys the patch actually mentions are coerced; absent ones keep their current value.
    const next = settingsFrom((key) => (patch[key] === undefined ? current[key] : coerceSetting(key, patch[key], current[key])))
    const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => next[k] !== current[k])
    for (const k of changed) {
      // Record before writing: the host may echo the change before the write resolves.
      this.written.set(k, JSON.stringify(next[k]))
      try {
        await this.deps.write(k, next[k] as JsonValue)
      } catch (e) {
        // No echo is coming for a refused write; forgetting it keeps a later real change visible.
        this.written.delete(k)
        throw e
      }
    }
    if (changed.length > 0) {
      await this.deps.rearmAlerts(changed)
      await this.deps.updateStatusBar()
      if (changed.includes('refreshMinutes')) await this.deps.reschedule()
      this.deps.notifyReportChanged()
    }
    return next
  }
}
