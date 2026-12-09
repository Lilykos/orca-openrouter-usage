// UTC day arithmetic for 'YYYY-MM-DD' dates. This is the one place that moves between an instant,
// a date string and a day boundary; everything else calls these helpers.
// A day is exactly 24 hours: no DST, no local time zone.

export const DAY_MS = 86_400_000

/** The UTC date of an instant, as 'YYYY-MM-DD'. */
export const utcDay = (t: number): string => new Date(t).toISOString().slice(0, 10)

/** Midnight UTC at the start of a 'YYYY-MM-DD' date, as ms. */
export const startOfDay = (day: string): number => Date.parse(day + 'T00:00:00Z')

/** The UTC date `n` days after `day` (before it when `n` is negative). */
export const addDays = (day: string, n: number): string => new Date(startOfDay(day) + n * DAY_MS).toISOString().slice(0, 10)

/** Whole days from `from` to `to`; negative when `to` is the earlier date. */
export const daysBetween = (from: string, to: string): number => Math.round((startOfDay(to) - startOfDay(from)) / DAY_MS)

/** The first UTC day of the month `day` falls in. */
export const monthStart = (day: string): string => {
  const d = new Date(startOfDay(day))
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10)
}

/** How many days the UTC month `day` falls in has (28, 29, 30 or 31). */
export const daysInMonth = (day: string): number => {
  const d = new Date(startOfDay(day))
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
}
