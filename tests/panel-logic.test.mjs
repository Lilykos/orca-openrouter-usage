// Fast Node assertions for the panel's pure helpers. The panel is one inline IIFE under a CSP, so
// there is no module to import: the helpers are lifted from panel/index.html by name and run in a
// Function scope with only the constants and state they close over. That keeps the assertions on the
// shipping source (not a copy) without starting Chrome or faking a DOM.
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const html = readFileSync(new URL('../panel/index.html', import.meta.url), 'utf8')
const src = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0]

/** A one-line `const name = ...` declaration from the panel source. */
function decl(name) {
  const m = src.match(new RegExp('^const ' + name + ' = .*$', 'm'))
  if (!m) throw new Error(`panel/index.html: no top-level const ${name}`)
  return m[0]
}

/** A `function name(...) { ... }` declaration, matched by braces (template ${...} stays balanced). */
function fn(name) {
  const start = src.indexOf('function ' + name + '(')
  if (start < 0) throw new Error(`panel/index.html: no function ${name}`)
  let depth = 0
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1)
  }
  throw new Error(`panel/index.html: unterminated function ${name}`)
}

/** The shipping helpers, in a scope where only their real dependencies are defined. */
function helpers({ lowBalanceUsd = 10, ds = null } = {}) {
  const dismissed = new Set()
  const state = { settings: { lowBalanceUsd }, ds }
  const body = [
    decl('MONTHS'), decl('MONTHS_LONG'), decl('WD'), decl('WEEKLY_AFTER'), decl('RESET'),
    decl('groupInt'), decl('esc'), decl('utcToday'), decl('weekday'), decl('dShort'), decl('dLong'),
    decl('weekStart'), decl('lowOf'), decl('keyName'), decl('pct'),
    fn('addDays'), fn('money'), fn('compact'), fn('addModels'), fn('runwayShort'), fn('warnings'),
    fn('aggregate'), fn('buckets'),
    'return { money, compact, pct, aggregate, buckets, warnings, runwayShort, addDays, utcToday }',
  ].join('\n')
  const make = new Function('dismissed', 'state', body)
  return { ...make(dismissed, state), dismissed, state }
}

const day = (date, total, byModel = {}, mix = {}, partial = false) => ({ date, total, byModel, mix, partial })
const mix = (cachedPrompt = 0, uncachedPrompt = 0, completion = 0, reasoning = 0) => ({ cachedPrompt, uncachedPrompt, completion, reasoning })

test('money formats dollars, thousands and sub-cent amounts', () => {
  const { money } = helpers()
  assert.equal(money(null), '—')
  assert.equal(money(NaN), '—')
  assert.equal(money(Infinity), '—')
  assert.equal(money(0), '$0.00')
  assert.equal(money(0.0004), '$0.0004')
  assert.equal(money(0.005), '$0.005')
  assert.equal(money(0.01), '$0.01')
  assert.equal(money(1234.5), '$1,234.50')
  assert.equal(money(-1234.5), '-$1,234.50')
})

test('compact shortens large counts without trailing .0', () => {
  const { compact } = helpers()
  assert.equal(compact(null), '—')
  assert.equal(compact(0), '0')
  assert.equal(compact(999), '999')
  assert.equal(compact(1000), '1K')
  assert.equal(compact(1500), '1.5K')
  assert.equal(compact(1_000_000), '1M')
  assert.equal(compact(2_500_000), '2.5M')
  assert.equal(compact(1_000_000_000), '1B')
  assert.equal(compact(-1500), '-1.5K')
})

test('pct keeps whole percents, one decimal under 10% and flags slivers', () => {
  const { pct } = helpers()
  assert.equal(pct(null), '—')
  assert.equal(pct(0), '0%')
  assert.equal(pct(0.004), '<1%')
  assert.equal(pct(0.005), '0.5%')
  assert.equal(pct(0.05), '5%')
  assert.equal(pct(0.083), '8.3%')
  assert.equal(pct(0.095), '10%')
  assert.equal(pct(0.42), '42%')
  assert.equal(pct(0.994), '99%')
  assert.equal(pct(0.995), '100%')
})

test('aggregate merges the days in a range and flags a lone partial day', () => {
  const { aggregate } = helpers()
  const rep = {
    daily: [
      day('2026-11-01', 1, { a: 1 }, mix(10, 5, 2, 1)),
      day('2026-11-02', 2, { a: 1, b: 1 }, mix(0, 20, 3, 0), true),
      day('2026-11-03', 4, { b: 4 }, mix(1, 0, 0, 0)),
    ],
  }
  const two = aggregate(rep, { from: '2026-11-01', to: '2026-11-02' })
  assert.equal(two.total, 3)
  assert.deepEqual(two.byModel, { a: 2, b: 1 })
  assert.deepEqual(two.mix, mix(10, 25, 5, 1))
  assert.equal(two.days, 2)
  assert.equal(two.partial, true)
  assert.equal(two.todayOnly, false)
  const today = aggregate(rep, { from: '2026-11-02', to: '2026-11-02' })
  assert.equal(today.total, 2)
  assert.equal(today.todayOnly, true)
  const none = aggregate(rep, { from: '2026-12-01', to: '2026-12-02' })
  assert.equal(none.total, 0)
  assert.deepEqual(none.byModel, {})
  assert.deepEqual(none.mix, mix())
  assert.equal(none.days, 0)
  assert.equal(none.todayOnly, false)
})

test('buckets stays daily up to 92 days and groups longer All ranges by week', () => {
  const { buckets, addDays, utcToday } = helpers()
  const today = utcToday()
  const series = (n) => Array.from({ length: n }, (_, i) => {
    const date = addDays(today, -(n - 1 - i))
    return day(date, i + 1, { m: i + 1 }, mix(), i === n - 1)
  })
  const daily = series(92)
  assert.equal(buckets({ range: 'all', daily }).length, 92)
  assert.ok(buckets({ range: 'all', daily }).every((b) => b.week === false))

  const long = series(93)
  const weeks = buckets({ range: 'all', daily: long })
  assert.ok(weeks.length < 93 && weeks.length > 5)
  assert.ok(weeks.every((b) => b.week === true))
  assert.ok(weeks.every((b) => new Date(b.from + 'T00:00:00Z').getUTCDay() === 1), 'every bucket starts on a Monday')
  assert.equal(weeks.reduce((n, b) => n + long.filter((d) => d.date >= b.from && d.date <= b.to).length, 0), 93)
  assert.equal(weeks.reduce((n, b) => n + b.total, 0), long.reduce((n, d) => n + d.total, 0))
  assert.equal(weeks.at(-1).partial, true)
  const last = long.filter((d) => d.date >= weeks.at(-1).from)
  assert.equal(weeks.at(-1).total, last.reduce((n, d) => n + d.total, 0))
  assert.deepEqual(weeks.at(-1).byModel, { m: last.reduce((n, d) => n + d.byModel.m, 0) })

  // A 7d range is daily even when the report carries more history than the range.
  assert.equal(buckets({ range: '7d', daily: series(7) }).length, 7)
})

test('runwayShort covers both a short runway and the low-balance alert', () => {
  const { runwayShort } = helpers({ lowBalanceUsd: 10 })
  assert.equal(runwayShort({ balance: { remaining: 4, daysLeft: 2, burnPerDay: 2 } }), true)
  assert.equal(runwayShort({ balance: { remaining: 4, daysLeft: 3, burnPerDay: 1.3 } }), true)
  assert.equal(runwayShort({ balance: { remaining: 9, daysLeft: null, burnPerDay: null } }), true)
  assert.equal(runwayShort({ balance: { remaining: 50, daysLeft: 10, burnPerDay: 5 } }), false)
  assert.equal(runwayShort({ balance: { remaining: 50, daysLeft: null, burnPerDay: null } }), false)
})

test('warnings reports runway, key limits, expiry and budget, and honours dismissals', () => {
  const h = helpers({ lowBalanceUsd: 10 })
  const rep = {
    balance: { remaining: 4, burnPerDay: 2, daysLeft: 2 },
    keys: [
      { hash: 'h1', name: 'prod', limit: 10, limitReset: 'weekly', health: { limit: 'near', usedFraction: 0.94 } },
      { hash: 'h2', name: 'old', limit: null, limitReset: null, expiresAt: '2026-12-12T00:00:00Z', health: { expiry: 'expiring' } },
    ],
    monthlyBudgetUsd: 20,
    tiles: { monthToDate: 25, monthProjected: 30 },
  }
  const w = h.warnings(rep)
  assert.equal(w.length, 4)
  assert.equal(w[0].id, 'runway:' + h.utcToday())
  assert.match(w[0].html, /2 days left/)
  assert.match(w[1].html, /94% of its \$10\.00 weekly limit/)
  assert.equal(w[2].id, 'key:h2:expiring')
  assert.match(w[3].html, /over your \$20\.00 budget/)

  h.dismissed.add(w[1].id)
  assert.equal(h.warnings(rep).length, 3)
  assert.ok(!h.warnings(rep).some((x) => x.id === 'key:h1:near'))
})

test('warnings handles a balance with no burn rate and a rejected DeepSeek key', () => {
  const h = helpers({ lowBalanceUsd: 10 })
  const rep = { balance: { remaining: 5, burnPerDay: null, daysLeft: null }, keys: [], monthlyBudgetUsd: 0, tiles: {} }
  const alert = h.warnings(rep)
  assert.equal(alert.length, 1)
  assert.match(alert[0].html, /below your \$10\.00 alert/)

  h.state.ds = { authFailed: true, balances: [] }
  const both = h.warnings(rep)
  assert.equal(both.length, 2)
  assert.equal(both[1].id, 'ds:auth')
  assert.match(both[1].html, /rejected the saved key/)
})

test('the dev helper hook is inert unless the panel is running its own mock', () => {
  const gate = src.indexOf('if (!window.orca || !window.orca.plugin) {')
  const hook = src.indexOf('window.__panel =')
  assert.ok(gate >= 0, 'the mock gate exists')
  assert.ok(hook > gate, 'window.__panel is assigned inside the mock gate')
  const block = src.slice(gate, hook)
  assert.ok(!/^\}/m.test(block.slice(1)), 'no closing brace before the hook: it is inside the if block')
  assert.equal(src.split('window.__panel').length, 2, 'the hook is assigned once')
  const line = src.slice(hook, src.indexOf('\n', hook))
  for (const name of ['money', 'pct', 'compact', 'aggregate', 'buckets', 'warnings', 'runwayShort']) {
    assert.match(line, new RegExp('\\b' + name + '\\b'), `window.__panel exposes ${name}`)
  }
})
