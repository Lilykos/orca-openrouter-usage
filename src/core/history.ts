// Pure helpers for the stored day history. Inputs are never mutated.

import type { DayRow } from '../protocol'
import { DAY_MS, utcDay } from './dates'

function compareRows(a: DayRow, b: DayRow): number {
  return (
    a.date.localeCompare(b.date) ||
    a.model.localeCompare(b.model) ||
    a.endpoint.localeCompare(b.endpoint)
  )
}

/**
 * Replaces every date present in `fresh` with the fresh rows for that date; keeps stored rows for
 * all other dates. The result is sorted by date, model, endpoint. Idempotent.
 */
export function mergeDays(stored: DayRow[], fresh: DayRow[]): DayRow[] {
  const freshDates = new Set(fresh.map((r) => r.date))
  const kept = stored.filter((r) => !freshDates.has(r.date))
  return [...kept, ...fresh].sort(compareRows)
}

/** Drops rows older than `maxDays` UTC days before `now`, so stored history cannot grow forever. */
export function pruneRows(rows: DayRow[], now: number, maxDays = 400): DayRow[] {
  const cutoff = utcDay(now - maxDays * DAY_MS)
  return rows.filter((r) => r.date >= cutoff)
}
