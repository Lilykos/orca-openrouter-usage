import { test, assert } from 'orca/testing'
import { currency, money, usd } from './format'

// These are the pinned values from #14: the worker must render money the way the panel's money()
// does, so the status bar, tooltips and notifications agree with the panel for the same amount.
test('money groups thousands and keeps sub-cent precision like the panel', () => {
  assert.equal(money(0), '$0.00')
  assert.equal(money(0.0004), '$0.0004')
  assert.equal(money(999.9), '$999.90')
  assert.equal(money(1234.5), '$1,234.50')
  assert.equal(money(1000000), '$1,000,000.00')
})

test('money signs negatives and leaves non-finite values blank', () => {
  assert.equal(money(-0.0004), '-$0.0004')
  assert.equal(money(-1234.5), '-$1,234.50')
  assert.equal(money(Number.NaN), '—')
  assert.equal(money(Number.POSITIVE_INFINITY), '—')
})

test('usd is the worker name for the same money format', () => {
  assert.equal(usd(1234.5), '$1,234.50')
  assert.equal(usd(0.0004), '$0.0004')
})

test('currency groups non-USD balances like the panel', () => {
  assert.equal(currency(1234.5, 'USD'), '$1,234.50')
  assert.equal(currency(1234.5, 'CNY'), '¥1,234.50')
  assert.equal(currency(1234.5, 'EUR'), '1,234.50 EUR')
  assert.equal(currency(0.0004, 'CNY'), '¥0.0004')
})
