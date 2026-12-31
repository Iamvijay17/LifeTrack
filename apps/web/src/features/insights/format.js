import { fmtDuration } from '@/lib/dates'

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** Rows of one week (Sunday first, as they are counted) in the order the person's week runs. */
export const fromWeekStart = (rows, weekStartsOn = 1) => [...rows.slice(weekStartsOn), ...rows.slice(0, weekStartsOn)]
/** "Saturdays", for the day of the week with this number (0 = Sunday). */
export const weekdayPlural = (n) => `${WEEKDAY[n]}s`

const num = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 1 })

/** One value, written for people. `null` is always an em dash: "no data" is never shown as 0. */
export function formatValue(kind, v, money) {
  if (v == null) return '—'
  if (kind === 'minutes') return fmtDuration(Math.round(v))
  if (kind === 'rate') return `${Math.round(v * 100)}%`
  if (kind === 'money') return money(v)
  if (kind === 'kg' || kind === 'g') return `${num(v)} ${kind}`
  if (kind === 'kcal' || kind === 'ml') return `${num(Math.round(v))} ${kind}`
  return num(v)
}

/** The change between two periods as short text: "+12%", "+5 pts" for rates, "+₹300" for money when the old value was 0. */
export function formatChange(row, money) {
  if (row.verdict === 'unavailable') return 'n/a'
  if (row.verdict === 'same') return 'no change'
  const sign = row.diff > 0 ? '+' : '−'
  if (row.kind === 'rate') return `${sign}${Math.round(Math.abs(row.diff) * 100)} pts`
  if (row.pct != null) return `${sign}${Math.round(Math.abs(row.pct) * 100)}%`
  return `${sign}${formatValue(row.kind, Math.abs(row.diff), money)}`
}

export const periodLabel = (kind, range, fmtDay) => {
  if (kind === 'day') return fmtDay(range.from, 'EEE d MMM yyyy')
  if (kind === 'week') return `${fmtDay(range.from, 'd MMM')} – ${fmtDay(range.to, 'd MMM yyyy')}`
  if (kind === 'month') return fmtDay(range.from, 'MMMM yyyy')
  if (kind === 'quarter') return `Q${Math.floor((Number(range.from.slice(5, 7)) - 1) / 3) + 1} ${range.from.slice(0, 4)}`
  if (kind === 'year') return range.from.slice(0, 4)
  return `${fmtDay(range.from, 'd MMM yyyy')} – ${fmtDay(range.to, 'd MMM yyyy')}`
}

export const KIND_NAME = { day: 'Daily', week: 'Weekly', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly', custom: 'Custom' }
