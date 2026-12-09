// Money and text formatting shared by the worker's services. Pure, no I/O.

const groupInt = (s: string): string => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/**
 * Money the way the panel's money() shows it: grouped thousands and two decimals, with three or
 * four decimals for sub-cent amounts, and a leading sign. The worker's status bar, tooltips and
 * notifications use this so the same amount reads the same in both places.
 *
 * Precision note: the panel's chart-axis labels deliberately keep their own rounding (they are
 * axis ticks, not money figures) and do not go through this helper.
 */
export const money = (n: number): string => {
  if (n == null || !isFinite(n)) return '—'
  const a = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  if (a !== 0 && a < 0.01) return sign + '$' + a.toFixed(a < 0.001 ? 4 : 3)
  const [i, f] = a.toFixed(2).split('.')
  return sign + '$' + groupInt(i) + '.' + f
}

/** USD money; the name the worker's services use. */
export const usd = money

/**
 * A balance in its own currency, matching the panel's cur(): USD and CNY use a symbol, any other
 * code trails the amount. Keeps DeepSeek's non-USD balances grouped like USD ones.
 */
export const currency = (n: number, code: string): string =>
  code === 'USD' ? money(n) : code === 'CNY' ? money(n).replace('$', '¥') : money(n).replace('$', '') + ' ' + code
