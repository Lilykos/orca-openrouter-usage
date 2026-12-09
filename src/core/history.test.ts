import { test, assert } from 'orca/testing'
import type { DayRow } from '../protocol'
import { mergeDays, pruneRows } from './history'

const row = (over: Partial<DayRow> & Pick<DayRow, 'date'>): DayRow => ({
  model: 'm/a',
  endpoint: 'e1',
  usage: 1,
  byokUsage: 0,
  requests: 1,
  prompt: 10,
  completion: 5,
  reasoning: 0,
  cached: 0,
  ...over
})

test('mergeDays replaces whole dates from fresh and keeps other stored dates', () => {
  const stored = [
    row({ date: '2026-11-01', usage: 1 }),
    row({ date: '2026-11-01', model: 'm/b', usage: 2 }),
    row({ date: '2026-11-02', usage: 3 })
  ]
  const fresh = [row({ date: '2026-11-01', usage: 9 })]
  const merged = mergeDays(stored, fresh)
  assert.deepEqual(merged, [row({ date: '2026-11-01', usage: 9 }), row({ date: '2026-11-02', usage: 3 })])
})

test('mergeDays drops stored rows of a fresh date even when fresh has fewer rows', () => {
  const stored = [row({ date: '2026-11-01', model: 'gone' }), row({ date: '2026-11-01', model: 'other' })]
  const merged = mergeDays(stored, [row({ date: '2026-11-01', model: 'other' })])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].model, 'other')
})

test('mergeDays keeps dates that only appear in stored, and adds dates only in fresh', () => {
  const merged = mergeDays([row({ date: '2026-10-01' })], [row({ date: '2026-11-01' })])
  assert.deepEqual(
    merged.map((r) => r.date),
    ['2026-10-01', '2026-11-01']
  )
})

test('mergeDays sorts by date, model, endpoint', () => {
  const merged = mergeDays(
    [],
    [
      row({ date: '2026-11-02', model: 'a' }),
      row({ date: '2026-11-01', model: 'b', endpoint: 'e3' }),
      row({ date: '2026-11-01', model: 'b', endpoint: 'e2' }),
      row({ date: '2026-11-01', model: 'b', endpoint: 'e1' }),
      row({ date: '2026-11-01', model: 'a' })
    ]
  )
  assert.deepEqual(
    merged.map((r) => `${r.date}|${r.model}|${r.endpoint}`),
    [
      '2026-11-01|a|e1',
      '2026-11-01|b|e1',
      '2026-11-01|b|e2',
      '2026-11-01|b|e3',
      '2026-11-02|a|e1'
    ]
  )
})

test('mergeDays is idempotent', () => {
  const stored = [row({ date: '2026-11-01', usage: 1 }), row({ date: '2026-10-30', usage: 4 })]
  const fresh = [row({ date: '2026-11-01', usage: 2 }), row({ date: '2026-11-03', usage: 5 })]
  const once = mergeDays(stored, fresh)
  const twice = mergeDays(once, fresh)
  assert.deepEqual(twice, once)
})

test('mergeDays does not mutate its inputs', () => {
  const stored = [row({ date: '2026-11-02' }), row({ date: '2026-11-01' })]
  const fresh = [row({ date: '2026-11-01', usage: 7 })]
  const storedCopy = JSON.parse(JSON.stringify(stored))
  const freshCopy = JSON.parse(JSON.stringify(fresh))
  mergeDays(stored, fresh)
  assert.deepEqual(stored, storedCopy)
  assert.deepEqual(fresh, freshCopy)
})

test('pruneRows drops rows older than the cutoff and keeps the rest', () => {
  const now = Date.parse('2026-11-10T12:00:00Z')
  const rows = [row({ date: '2025-09-01' }), row({ date: '2025-10-06' }), row({ date: '2026-11-09' })]
  assert.deepEqual(pruneRows(rows, now, 400).map((r) => r.date), ['2025-10-06', '2026-11-09'])
  assert.equal(rows.length, 3) // input untouched
  assert.deepEqual(pruneRows(rows, now, 5).map((r) => r.date), ['2026-11-09'])
})
