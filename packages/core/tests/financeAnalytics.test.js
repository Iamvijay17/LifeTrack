import { describe, expect, it } from 'vitest'
import {
  NO_FILTERS, activeFilterCount, bucketSeries, bucketUnit, budgetMonthOf, budgetsToCopy, categoryBudgets, change, filterTransactions,
  inPeriod, monthPeriod, resolvePeriod, shiftPeriod, totals, transactionStats, trendWindow,
} from '../src/financeAnalytics'

const TODAY = '2026-11-11' // a Wednesday
let n = 0
const T = (o) => ({ id: `t${++n}`, type: 'expense', amount_paise: 10000, category: 'Food', txn_date: TODAY, note: '', payment_method: 'UPI', recurring_date: null, recurring_rule_id: null, created_at: '2026-11-01T00:00:00Z', ...o })
const at = (preset, extra = {}, today = TODAY, opts) => resolvePeriod({ preset, shift: 0, from: '', to: '', ...extra }, today, opts)
const range = (p) => [p.from, p.to]

describe('periods', () => {
  it.each([
    ['today', '2026-11-11', '2026-11-11'],
    ['yesterday', '2026-11-10', '2026-11-10'],
    ['this_week', '2026-11-09', '2026-11-15'],
    ['last_week', '2026-11-02', '2026-11-08'],
    ['this_month', '2026-11-01', '2026-11-30'],
    ['last_month', '2026-10-01', '2026-10-31'],
    ['last_3_months', '2026-09-01', '2026-11-30'],
    ['last_6_months', '2026-06-01', '2026-11-30'],
    ['this_year', '2026-01-01', '2026-12-31'],
    ['last_year', '2025-01-01', '2025-12-31'],
  ])('%s', (preset, from, to) => expect(range(at(preset))).toEqual([from, to]))

  it('respects the week start', () => expect(range(at('this_week', {}, TODAY, { weekStartsOn: 0 }))).toEqual(['2026-11-08', '2026-11-14']))
  it('crosses year boundaries and handles leap years', () => {
    expect(range(at('last_month', {}, '2027-01-05'))).toEqual(['2026-12-01', '2026-12-31'])
    expect(range(at('last_3_months', {}, '2027-01-31'))).toEqual(['2026-11-01', '2027-01-31'])
    expect(range(at('this_month', {}, '2028-02-10'))).toEqual(['2028-02-01', '2028-02-29'])
    expect(range(at('yesterday', {}, '2028-03-01'))).toEqual(['2028-02-29', '2028-02-29'])
  })
  it('steps by the size of the window', () => {
    const step = (preset, by) => range(resolvePeriod(shiftPeriod({ preset, shift: 0 }, by), TODAY))
    expect(step('this_month', -1)).toEqual(['2026-10-01', '2026-10-31'])
    expect(step('last_month', 1)).toEqual(['2026-11-01', '2026-11-30'])
    expect(step('last_3_months', -1)).toEqual(['2026-06-01', '2026-08-31'])
    expect(step('this_week', -1)).toEqual(['2026-11-02', '2026-11-08'])
    expect(step('yesterday', -1)).toEqual(['2026-11-09', '2026-11-09'])
    expect(step('this_year', -2)).toEqual(['2024-01-01', '2024-12-31'])
  })
  it('monthPeriod points at any month', () => expect(range(resolvePeriod(monthPeriod('2025-02-01', TODAY), TODAY))).toEqual(['2025-02-01', '2025-02-28']))
  it('custom ranges are swapped when reversed, open ends are filled, and they shift by their own length', () => {
    expect(range(at('custom', { from: '2026-11-05', to: '2026-11-01' }))).toEqual(['2026-11-01', '2026-11-05'])
    expect(range(at('custom'))).toEqual(['2026-11-01', TODAY])
    expect(range(at('custom', { from: '2026-12-01' }))).toEqual(['2026-12-01', '2026-12-01'])
    expect(range(at('custom', { from: '2026-11-06', to: '2026-11-10', shift: -1 }))).toEqual(['2026-11-01', '2026-11-05'])
  })
  it('all time spans the data and has nothing to compare with', () => {
    const p = resolvePeriod({ preset: 'all' }, TODAY, { transactions: [T({ txn_date: '2024-03-02' }), T({ txn_date: '2026-12-24' })] })
    expect(p).toMatchObject({ from: '2024-03-02', to: '2026-12-24', previous: null, canShift: false })
    expect(range(resolvePeriod({ preset: 'all' }, TODAY))).toEqual([TODAY, TODAY])
  })
  it('compares a running period with the same number of days before it, a finished one with the whole window', () => {
    expect(at('this_month').previous).toEqual({ from: '2026-10-01', to: '2026-10-11', partial: true })
    expect(at('last_month').previous).toEqual({ from: '2026-09-01', to: '2026-09-30', partial: false })
    expect(at('this_month', {}, '2026-03-31').previous).toMatchObject({ from: '2026-02-01', to: '2026-02-28' })
    expect(at('this_week').previous).toMatchObject({ from: '2026-11-02', to: '2026-11-04' })
    expect(at('last_3_months').previous).toMatchObject({ from: '2026-06-01', to: '2026-08-11' })
    expect(at('this_year').previous).toMatchObject({ from: '2025-01-01', to: '2025-11-11' })
    expect(at('custom', { from: '2026-10-01', to: '2026-10-10' }).previous).toEqual({ from: '2026-09-21', to: '2026-09-30', partial: false })
  })
  it('knows when a budget month applies', () => {
    expect(budgetMonthOf(at('this_week'))).toBe('2026-11-01')
    expect(budgetMonthOf(at('last_3_months'))).toBeNull()
    expect(budgetMonthOf(at('this_week', {}, '2026-12-01'))).toBeNull()
  })
  it('includes both edges', () => {
    const rows = ['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01'].map((txn_date) => T({ txn_date }))
    expect(inPeriod(rows, at('this_month')).map((t) => t.txn_date)).toEqual(['2026-11-01', '2026-11-30'])
  })
})

describe('filters and sorting', () => {
  const rows = [
    T({ id: 'a', amount_paise: 500, category: 'Food', payment_method: 'Credit card', txn_date: '2026-11-01' }),
    T({ id: 'b', amount_paise: 900, category: 'Travel', payment_method: 'Cash', txn_date: '2026-11-03', note: 'Taxi' }),
    T({ id: 'c', amount_paise: 100, category: 'Bills', payment_method: 'Credit card', txn_date: '2026-11-02', recurring_date: '2026-11-02' }),
    T({ id: 'd', amount_paise: 7000, type: 'income', category: 'Salary', payment_method: 'Bank transfer', txn_date: '2026-11-04' }),
  ]
  const ids = (f, sort) => filterTransactions(rows, f, sort).map((t) => t.id)
  it('combines several values of one filter with several filters', () => {
    expect(ids({ methods: ['Credit card', 'Cash'] })).toEqual(['b', 'c', 'a'])
    expect(ids({ methods: ['Credit card'], categories: ['Bills', 'Travel'] })).toEqual(['c'])
    expect(ids({ types: ['income', 'expense'], q: 'taxi' })).toEqual(['b'])
    expect(ids(NO_FILTERS)).toEqual(['d', 'b', 'c', 'a'])
  })
  it('amount bounds are inclusive and zero is a real bound', () => {
    expect(ids({ min: 500, max: 900 })).toEqual(['b', 'a'])
    expect(ids({ max: 0 })).toEqual([])
    expect(ids({ min: 0 })).toHaveLength(4)
  })
  it('recurring and not recurring', () => {
    expect(ids({ recurring: 'yes' })).toEqual(['c'])
    expect(ids({ recurring: 'no' })).toEqual(['d', 'b', 'a'])
  })
  it('still understands the single-value form', () => {
    expect(ids({ type: 'expense', method: 'Cash' })).toEqual(['b'])
    expect(ids({ category: '', from: '2026-11-02', to: '2026-11-03' })).toEqual(['b', 'c'])
  })
  it('sorts every way without touching the input', () => {
    expect(ids({}, 'oldest')).toEqual(['a', 'c', 'b', 'd'])
    expect(ids({}, 'highest')).toEqual(['d', 'b', 'a', 'c'])
    expect(ids({}, 'lowest')).toEqual(['c', 'a', 'b', 'd'])
    expect(ids({}, 'category_az')).toEqual(['c', 'a', 'd', 'b'])
    expect(ids({}, 'category_za')).toEqual(['b', 'd', 'a', 'c'])
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('counts the filters in use', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0)
    expect(activeFilterCount({ ...NO_FILTERS, methods: ['Cash', 'UPI'], min: 0, q: ' x ' })).toBe(3)
  })
})

describe('statistics', () => {
  const rows = [
    T({ amount_paise: 1000, payment_method: 'Credit card' }),
    T({ amount_paise: 2001, category: 'Travel', payment_method: 'Credit card' }),
    T({ type: 'income', category: 'Salary', amount_paise: 50000 }),
    T({ type: 'savings', category: 'Goal', amount_paise: 3000 }),
  ]
  it('keeps types apart and nets them', () => expect(totals(rows)).toEqual({ income: 50000, expense: 3001, savings: 3000, net: 43999, count: 4 }))
  it('describes expenses when there are any: whole paise, never mixed with income', () => {
    const s = transactionStats(rows)
    expect(s).toMatchObject({ basis: 'expense', basisCount: 2, basisTotal: 3001, average: 1501 })
    expect([s.highest.amount_paise, s.lowest.amount_paise]).toEqual([2001, 1000])
    expect(s.categories.map((c) => [c.key, c.paise, c.count])).toEqual([['Travel', 2001, 1], ['Food', 1000, 1]])
    expect(s.methods).toEqual([{ key: 'Credit card', paise: 3001, count: 2, share: 1 }])
  })
  it('falls back to the type that is there, and to nothing', () => {
    expect(transactionStats([rows[2]])).toMatchObject({ basis: 'income', average: 50000 })
    expect(transactionStats([])).toMatchObject({ count: 0, average: null, highest: null, lowest: null, categories: [] })
  })
  it('change has no percentage without a base', () => {
    expect(change(150, 100)).toEqual({ diff: 50, percent: 50 })
    expect(change(50, 100)).toEqual({ diff: -50, percent: -50 })
    expect(change(50, 0)).toEqual({ diff: 50, percent: null })
  })
})

describe('series', () => {
  it('picks a bucket size from the length', () => {
    expect(bucketUnit(at('this_month'))).toBe('day')
    expect(bucketUnit(at('last_6_months'))).toBe('week')
    expect(bucketUnit(at('this_year'))).toBe('month')
    expect(bucketUnit({ from: '2020-01-01', to: '2026-01-01' })).toBe('year')
  })
  it('every bucket exists, totals match the rows, nothing outside is counted', () => {
    const rows = [T({ txn_date: '2026-09-15', amount_paise: 100 }), T({ txn_date: '2026-11-02', type: 'income', amount_paise: 900 }), T({ txn_date: '2025-01-01' })]
    const s = bucketSeries(rows, { from: '2026-09-01', to: '2026-11-30' }, { unit: 'month' })
    expect(s.map((b) => [b.label, b.income, b.expense, b.net])).toEqual([['Sep', 0, 100, -100], ['Oct', 0, 0, 0], ['Nov', 900, 0, 900]])
    expect(bucketSeries([], at('this_month'))).toHaveLength(30)
    expect(bucketSeries([], { from: '2025-12-01', to: '2026-01-31' }, { unit: 'month' }).map((b) => b.label)).toEqual(['Dec 25', 'Jan 26'])
  })
  it('the trend shows at least six months, or the whole of a longer window', () => {
    expect(trendWindow(at('this_month'))).toEqual({ from: '2026-06-01', to: '2026-11-30' })
    expect(trendWindow(at('this_year'))).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })
})

describe('category budgets', () => {
  const budgets = [
    { id: 'o', month: '2026-11-01', category: '', amount_paise: 100000 },
    { id: 'f', month: '2026-11-01', category: 'Food', amount_paise: 10000 },
    { id: 't', month: '2026-11-01', category: 'Travel', amount_paise: 5000 },
    { id: 'z', month: '2026-11-01', category: 'Health', amount_paise: 0 },
    { id: 'p', month: '2026-10-01', category: 'Bills', amount_paise: 7000 },
    { id: 'q', month: '2026-10-01', category: 'Food', amount_paise: 1 },
  ]
  const tx = [
    T({ amount_paise: 8000 }),
    T({ category: 'Travel', amount_paise: 6000 }),
    T({ type: 'savings', category: 'Food', amount_paise: 9999 }),
    T({ txn_date: '2026-10-31', amount_paise: 9999 }),
  ]
  it('counts only that month’s expenses; the overall and zero budgets are not listed', () => {
    expect(categoryBudgets(budgets, tx, '2026-11-01').map((b) => [b.category, b.spent, b.remaining, b.count, b.level])).toEqual([
      ['Travel', 6000, -1000, 1, 'danger'],
      ['Food', 8000, 2000, 1, 'warning'],
    ])
  })
  it('exactly 100% is a warning, not over', () => {
    expect(categoryBudgets([budgets[1]], [T({ amount_paise: 10000 })], '2026-11-01')[0]).toMatchObject({ used: 1, level: 'warning', remaining: 0 })
  })
  it('copies only what the month is missing', () => {
    expect(budgetsToCopy(budgets, '2026-11-01')).toEqual([{ month: '2026-11-01', category: 'Bills', amount_paise: 7000 }])
    expect(budgetsToCopy(budgets, '2026-12-01').map((b) => b.category)).toEqual(['Food', 'Travel'])
  })
})
