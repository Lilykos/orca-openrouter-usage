import { test, assert } from 'orca/testing'
import { DAY_MS, addDays, daysBetween, daysInMonth, monthStart, startOfDay, utcDay } from './dates'

test('startOfDay is midnight UTC of a date, as an instant', () => {
  assert.equal(startOfDay('2026-11-10'), Date.parse('2026-11-10T00:00:00Z'))
  assert.equal(startOfDay('2026-11-10') % DAY_MS, 0)
  assert.equal(startOfDay('2026-03-01') - startOfDay('2026-02-28'), DAY_MS)
})

test('utcDay reads the UTC date of an instant, not the local one', () => {
  assert.equal(utcDay(Date.parse('2026-11-10T12:00:00Z')), '2026-11-10')
  assert.equal(utcDay(Date.parse('2026-11-10T23:59:59Z')), '2026-11-10')
  assert.equal(utcDay(Date.parse('2026-11-11T00:00:00Z')), '2026-11-11')
})

test('addDays crosses month and year boundaries in both directions', () => {
  assert.equal(addDays('2026-11-10', 1), '2026-11-11')
  assert.equal(addDays('2026-11-30', 1), '2026-12-01')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2026-02-28', 1), '2026-03-01')
  assert.equal(addDays('2026-01-01', -1), '2025-12-31')
})

test('addDays handles leap days', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2028-02-29', 1), '2028-03-01')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
})

test('daysBetween counts whole days and is signed', () => {
  assert.equal(daysBetween('2026-11-03', '2026-11-10'), 7)
  assert.equal(daysBetween('2026-11-10', '2026-11-10'), 0)
  assert.equal(daysBetween('2026-11-10', '2026-11-03'), -7)
  assert.equal(daysBetween('2026-10-11', '2026-11-10'), 30)
  assert.equal(daysBetween('2026-11-03', '2026-11-10') * DAY_MS, 7 * DAY_MS)
})

test('monthStart is the first day of the UTC month', () => {
  assert.equal(monthStart('2026-11-10'), '2026-11-01')
  assert.equal(monthStart('2026-11-01'), '2026-11-01')
  assert.equal(monthStart('2026-12-31'), '2026-12-01')
})

test('daysInMonth knows 30- and 31-day months and leap February', () => {
  assert.equal(daysInMonth('2026-01-31'), 31)
  assert.equal(daysInMonth('2026-04-15'), 30)
  assert.equal(daysInMonth('2026-02-10'), 28)
  assert.equal(daysInMonth('2028-02-10'), 29)
  assert.equal(daysInMonth('2026-12-01'), 31)
})
