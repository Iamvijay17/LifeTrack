// GENERATED from packages/core/src/financeAnalytics.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Finance periods, filters, statistics and category budgets: the one place web and mobile get these numbers from. Pure, no I/O.
// Amounts are integer paise throughout; averages are rounded to a whole paisa.
import { addDays, addMonths, compareNames, compareText, diffDays, eachDay, fmtDay, monthEnd, monthKey, monthStart, startOfWeek } from '@lifetrack/utils'

// ------------------------------------------------------------------ periods
export const PERIOD_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_3_months', label: 'Last 3 months' },
  { value: 'last_6_months', label: 'Last 6 months' },
  { value: 'this_year', label: 'This year' },
  { value: 'last_year', label: 'Last year' },
  { value: 'custom', label: 'Custom range' },
  { value: 'all', label: 'All time' },
]
export const DEFAULT_PERIOD = Object.freeze({ preset: 'this_month', shift: 0, from: '', to: '' })

/** The period that shows one particular month (`month` is any day in it). */
export function monthPeriod(month, today) {
  const [y, m] = month.split('-').map(Number)
  const [ty, tm] = today.split('-').map(Number)
  return { ...DEFAULT_PERIOD, shift: (y - ty) * 12 + (m - tm) }
}

const lastDayOfMonths = (start, count) => monthEnd(addMonths(start, count - 1))

// For each preset: the window `shift` steps away from the preset's own (step = a day, a week, the window's number of months, or a year).
const WINDOWS = {
  today: { unit: 'day', at: 0 },
  yesterday: { unit: 'day', at: -1 },
  this_week: { unit: 'week', at: 0 },
  last_week: { unit: 'week', at: -1 },
  this_month: { unit: 'month', count: 1, at: 0 },
  last_month: { unit: 'month', count: 1, at: -1 },
  last_3_months: { unit: 'month', count: 3, at: 0 },
  last_6_months: { unit: 'month', count: 6, at: 0 },
  this_year: { unit: 'year', at: 0 },
  last_year: { unit: 'year', at: -1 },
}

function windowAt(unit, count, step, today, weekStartsOn) {
  if (unit === 'day') {
    const d = addDays(today, step)
    return { from: d, to: d }
  }
  if (unit === 'week') {
    const from = addDays(startOfWeek(today, weekStartsOn), step * 7)
    return { from, to: addDays(from, 6) }
  }
  if (unit === 'month') {
    // "Last 3 months" is this month and the two before it; stepping moves by the whole window.
    const from = addMonths(monthStart(today), step * count - (count - 1))
    return { from, to: lastDayOfMonths(from, count) }
  }
  const year = Number(today.slice(0, 4)) + step
  return { from: `${year}-01-01`, to: `${year}-12-31` }
}

function periodLabel(unit, count, { from, to }, today) {
  if (unit === 'day') return from === today ? 'Today' : from === addDays(today, -1) ? 'Yesterday' : fmtDay(from, 'EEE, d MMM yyyy')
  if (unit === 'month' && count === 1) return fmtDay(from, 'MMMM yyyy')
  if (unit === 'month') return `${fmtDay(from, 'MMM yyyy')} – ${fmtDay(to, 'MMM yyyy')}`
  if (unit === 'year') return from.slice(0, 4)
  return from === to ? fmtDay(from, 'd MMM yyyy') : `${fmtDay(from, 'd MMM yyyy')} – ${fmtDay(to, 'd MMM yyyy')}`
}

/** The comparable window just before `w`. While `w` is still running, only the same number of elapsed days is compared. */
function previousWindow(unit, count, w, today) {
  let prev
  if (unit === 'month') {
    const from = addMonths(w.from, -count)
    prev = { from, to: lastDayOfMonths(from, count) }
  } else if (unit === 'year') {
    const year = Number(w.from.slice(0, 4)) - 1
    prev = { from: `${year}-01-01`, to: `${year}-12-31` }
  } else {
    const length = diffDays(w.to, w.from) + 1
    prev = { from: addDays(w.from, -length), to: addDays(w.from, -1) }
  }
  const running = w.from <= today && today < w.to
  if (!running) return { ...prev, partial: false }
  const sameDays = addDays(prev.from, diffDays(today, w.from))
  return { from: prev.from, to: sameDays < prev.to ? sameDays : prev.to, partial: true }
}

/**
 * What a period selection means today. Returns { preset, from, to, label, unit, previous, canShift, isCurrent }.
 * `previous` is null for "all time". `transactions` is only needed for "all time" (to know where it starts and ends).
 * @param {{ preset?: string, shift?: number, from?: string, to?: string }} period
 * @param {string} today
 * @param {{ weekStartsOn?: number, transactions?: any[] }} [options]
 * @param {any} period
 * @param {string} today
 * @param {{ weekStartsOn?: number, transactions?: any[] }} [opts]
 */
export function resolvePeriod(period, today, { weekStartsOn = 1, transactions = [] } = {}) {
  const { preset = 'this_month', shift = 0 } = period ?? {}
  if (preset === 'all') {
    let from = today
    let to = today
    for (const t of transactions) {
      if (t.txn_date < from) from = t.txn_date
      if (t.txn_date > to) to = t.txn_date
    }
    return { preset, from, to, label: 'All time', unit: 'all', previous: null, canShift: false, isCurrent: true }
  }
  if (preset === 'custom') {
    let from = period.from || period.to || monthStart(today)
    let to = period.to || (period.from && period.from > today ? period.from : today)
    if (from > to) [from, to] = [to, from]
    const length = diffDays(to, from) + 1
    const moved = { from: addDays(from, shift * length), to: addDays(to, shift * length) }
    return {
      preset,
      ...moved,
      label: periodLabel('custom', 0, moved, today),
      unit: 'custom',
      previous: previousWindow('custom', 0, moved, today),
      canShift: true,
      isCurrent: shift === 0,
    }
  }
  const spec = WINDOWS[preset] ?? WINDOWS.this_month
  const count = spec.count ?? 1
  // `at` counts single units ("last month" = one month back); `shift` counts whole windows.
  const base =
    spec.unit === 'month'
      ? windowAt('month', count, shift, addMonths(monthStart(today), spec.at), weekStartsOn)
      : windowAt(spec.unit, count, spec.at + shift, today, weekStartsOn)
  return {
    preset,
    ...base,
    label: periodLabel(spec.unit, count, base, today),
    unit: spec.unit,
    previous: previousWindow(spec.unit, count, base, today),
    canShift: true,
    isCurrent: shift === 0,
  }
}

export const shiftPeriod = (period, step) => ({ ...period, shift: (period.shift ?? 0) + step })

/** @template T @param {T[]} transactions @param {{ from: string, to: string }} period @returns {T[]} */
export const inPeriod = (transactions, { from, to }) => transactions.filter((t) => t.txn_date >= from && t.txn_date <= to)

/** The first of the month when the window lies inside one calendar month (budgets are monthly), else null. */
export const budgetMonthOf = ({ from, to }) => (monthKey(from) === monthKey(to) ? monthStart(from) : null)

// ------------------------------------------------------------------ filters
export const NO_FILTERS = Object.freeze({
  types: [],
  categories: [],
  methods: [],
  q: '',
  min: null, // paise, inclusive
  max: null, // paise, inclusive
  recurring: '', // '' | 'yes' | 'no'
})

export const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'highest', label: 'Highest amount' },
  { value: 'lowest', label: 'Lowest amount' },
  { value: 'category_az', label: 'Category A–Z' },
  { value: 'category_za', label: 'Category Z–A' },
]

// A filter field may be one value ('' = any) or a list ([] = any).
const list = (many, one) => (many?.length ? many : one ? [one] : null)

/** A recurring transaction was posted by a rule. `recurring_date` survives the rule being deleted. */
export const isRecurring = (t) => t.recurring_date != null || t.recurring_rule_id != null

/**
 * How many separate filters are narrowing the list (search included).
 * @param {{ types?: string[], type?: string, categories?: string[], category?: string, methods?: string[], method?: string, q?: string, min?: number | null, max?: number | null, recurring?: string, from?: string, to?: string }} [f]
 */
export function activeFilterCount(f = {}) {
  return [
    list(f.types, f.type),
    list(f.categories, f.category),
    list(f.methods, f.method),
    f.q?.trim(),
    f.min != null || null,
    f.max != null || null,
    f.recurring,
    f.from,
    f.to,
  ].filter(Boolean).length
}

const byNewest = (a, b) => compareText(b.txn_date + b.created_at, a.txn_date + a.created_at)
const COMPARE = {
  newest: byNewest,
  oldest: (a, b) => byNewest(b, a),
  highest: (a, b) => b.amount_paise - a.amount_paise || byNewest(a, b),
  lowest: (a, b) => a.amount_paise - b.amount_paise || byNewest(a, b),
  category_az: (a, b) => compareNames(a.category, b.category) || byNewest(a, b),
  category_za: (a, b) => compareNames(b.category, a.category) || byNewest(a, b),
}

export const sortTransactions = (rows, sort = 'newest') => [...rows].sort(COMPARE[sort] ?? byNewest)

/**
 * Transactions matching every filter that is set (values inside one filter are alternatives), in `sort` order.
 * Accepts the lists (types, categories, methods) and the single-value forms (type, category, method), plus from / to dates.
 * @template T
 * @param {T[]} transactions
 * @param {{ types?: string[], type?: string, categories?: string[], category?: string, methods?: string[], method?: string, q?: string, min?: number | null, max?: number | null, recurring?: string, from?: string, to?: string }} [f]
 * @param {string} [sort]
 * @returns {T[]}
 */
export function filterTransactions(transactions, f = {}, sort = 'newest') {
  const types = list(f.types, f.type)
  const categories = list(f.categories, f.category)
  const methods = list(f.methods, f.method)
  const q = (f.q ?? '').trim().toLowerCase()
  const rows = transactions.filter(
    (t) =>
      (!types || types.includes(t.type)) &&
      (!categories || categories.includes(t.category)) &&
      (!methods || methods.includes(t.payment_method ?? 'Other')) &&
      (!f.from || t.txn_date >= f.from) &&
      (!f.to || t.txn_date <= f.to) &&
      (f.min == null || t.amount_paise >= f.min) &&
      (f.max == null || t.amount_paise <= f.max) &&
      (!f.recurring || isRecurring(t) === (f.recurring === 'yes')) &&
      (!q || `${t.note ?? ''} ${t.category} ${t.payment_method ?? ''}`.toLowerCase().includes(q)),
  )
  return rows.sort(COMPARE[sort] ?? byNewest)
}

// --------------------------------------------------------------- statistics
/**
 * @param {any[]} rows
 * @returns {{ income: number, expense: number, savings: number, net: number, count: number }}
 */
export function totals(rows) {
  const out = { income: 0, expense: 0, savings: 0, count: rows.length }
  for (const t of rows) out[t.type] += t.amount_paise
  out.net = out.income - out.expense - out.savings
  return out
}

function groups(rows, keyOf) {
  const m = new Map()
  let total = 0
  for (const t of rows) {
    const key = keyOf(t)
    const g = m.get(key) ?? { key, paise: 0, count: 0 }
    g.paise += t.amount_paise
    g.count++
    total += t.amount_paise
    m.set(key, g)
  }
  return [...m.values()].map((g) => ({ ...g, share: total ? g.paise / total : 0 })).sort((a, b) => b.paise - a.paise || compareNames(a.key, b.key))
}

/**
 * Statistics for exactly the rows given (pass the filtered list). Adding income to spending means nothing, so the average, the
 * largest and smallest and the breakdowns describe one type, `basis`: expenses when there are any, else the type that is there.
 */
export function transactionStats(rows) {
  const t = totals(rows)
  const basis = ['expense', 'income', 'savings'].find((type) => rows.some((r) => r.type === type)) ?? 'expense'
  const of = rows.filter((r) => r.type === basis)
  let highest = null
  let lowest = null
  for (const r of of) {
    if (!highest || r.amount_paise > highest.amount_paise) highest = r
    if (!lowest || r.amount_paise < lowest.amount_paise) lowest = r
  }
  return {
    ...t,
    basis,
    basisCount: of.length,
    basisTotal: t[basis],
    average: of.length ? Math.round(t[basis] / of.length) : null,
    highest,
    lowest,
    categories: groups(of, (r) => r.category),
    methods: groups(of, (r) => r.payment_method ?? 'Other'),
  }
}

/** Change from `previous` to `current` as { diff, percent }. `percent` is null when there is nothing to compare against. */
export function change(current, previous) {
  return { diff: current - previous, percent: previous ? Math.round(((current - previous) / Math.abs(previous)) * 100) : null }
}

// ------------------------------------------------------------------- series
export const bucketUnit = ({ from, to }) => {
  const days = diffDays(to, from) + 1
  return days <= 62 ? 'day' : days <= 186 ? 'week' : days <= 1100 ? 'month' : 'year'
}

const bucketKey = (day, unit, weekStartsOn) =>
  unit === 'day' ? day : unit === 'week' ? startOfWeek(day, weekStartsOn) : unit === 'month' ? monthStart(day) : `${day.slice(0, 4)}-01-01`

const bucketLabel = (key, unit, spansYears) =>
  unit === 'year' ? key.slice(0, 4) : unit === 'month' ? fmtDay(key, spansYears ? 'MMM yy' : 'MMM') : fmtDay(key, 'd MMM')

/**
 * Income, expense, savings and net per day / week / month / year across the window, oldest first, empty buckets included.
 * `rows` are expected to be inside the window already.
 * @param {any[]} rows
 * @param {{ from: string, to: string }} period
 * @param {{ unit?: string, weekStartsOn?: number }} [opts]
 * @returns {{ key: string, label: string, income: number, expense: number, savings: number, net: number }[]}
 */
export function bucketSeries(rows, { from, to }, { unit = bucketUnit({ from, to }), weekStartsOn = 1 } = {}) {
  const spansYears = from.slice(0, 4) !== to.slice(0, 4)
  const buckets = new Map()
  const add = (day) => {
    const key = bucketKey(day, unit, weekStartsOn)
    if (!buckets.has(key)) buckets.set(key, { key, label: bucketLabel(key, unit, spansYears), income: 0, expense: 0, savings: 0, net: 0 })
    return buckets.get(key)
  }
  if (unit === 'day' || unit === 'week') for (const d of eachDay(from, to)) add(d)
  else for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) add(m)
  for (const t of rows) {
    if (t.txn_date < from || t.txn_date > to) continue
    const b = add(t.txn_date)
    b[t.type] += t.amount_paise
    b.net = b.income - b.expense - b.savings
  }
  return [...buckets.values()]
}

/** The months the trend chart shows: at least six ending where the window ends, or every month of a longer window. */
export function trendWindow({ from, to }, months = 6) {
  const earliest = addMonths(monthStart(to), -(months - 1))
  const start = monthStart(from) < earliest ? monthStart(from) : earliest
  return { from: start, to: monthEnd(to) }
}

// --------------------------------------------------------- category budgets
/**
 * A month's category budgets with what was spent against each: [{ id, category, allocated, spent, remaining, used, count, level }],
 * most used first. `used` is a fraction; `level` is 'ok' below 80%, 'warning' from 80% to 100%, 'danger' above.
 * The overall budget (category '') is separate: category budgets never add to or take from it.
 */
export function categoryBudgets(budgets = [], transactions = [], month) {
  const mk = monthKey(month)
  const spent = new Map()
  for (const t of transactions) {
    if (t.type !== 'expense' || monthKey(t.txn_date) !== mk) continue
    const g = spent.get(t.category) ?? { paise: 0, count: 0 }
    g.paise += t.amount_paise
    g.count++
    spent.set(t.category, g)
  }
  return budgets
    .filter((b) => b.category && monthKey(b.month) === mk && b.amount_paise > 0)
    .map((b) => {
      const s = spent.get(b.category) ?? { paise: 0, count: 0 }
      const used = s.paise / b.amount_paise
      return {
        id: b.id,
        category: b.category,
        allocated: b.amount_paise,
        spent: s.paise,
        remaining: b.amount_paise - s.paise,
        used,
        count: s.count,
        level: used > 1 ? 'danger' : used >= 0.8 ? 'warning' : 'ok',
      }
    })
    .sort((a, b) => b.used - a.used || compareNames(a.category, b.category))
}

/** Last month's category budgets that `month` does not have yet, as rows ready to save. */
export function budgetsToCopy(budgets = [], month) {
  const prev = monthKey(addMonths(month, -1))
  const here = new Set(budgets.filter((b) => monthKey(b.month) === monthKey(month)).map((b) => b.category))
  return budgets
    .filter((b) => b.category && monthKey(b.month) === prev && b.amount_paise > 0 && !here.has(b.category))
    .map((b) => ({ month: monthStart(month), category: b.category, amount_paise: b.amount_paise }))
}
