// GENERATED from packages/core/src/automationReports.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Routine Automation: the summaries a routine can write ("Weekly progress", "Month-end finance"...). Pure: it reads the rows the engine already
// holds (`src.raw`, keyed by table name) and returns a note title, a Markdown body and a one-line headline. It is built on the Then vs Now engine,
// so a report and the Then vs Now page always agree, and it follows the same honesty rules: a figure with nothing recorded is left out
// (never written as 0), and a report with no data at all is not written.
import { addDays, fmtDay, fmtDuration, formatMoney, monthEnd, monthStart, startOfWeek } from '@lifetrack/utils'
import { reportDef } from './automation.js'
import { buildThenNow, describeChange } from './thenNow.js'

const pct = (v) => `${Math.round(v * 100)}%`

/** One figure as text, by its kind. */
export function fmtValue(kind, v, ctx = {}) {
  if (v == null) return 'n/a'
  switch (kind) {
    case 'minutes': return fmtDuration(Math.round(v))
    case 'money': return formatMoney(Math.round(v), ctx.currency ?? 'INR')
    case 'rate': return pct(v)
    case 'kg': return `${Math.round(v * 10) / 10} kg`
    case 'ml': return `${Math.round(v)} ml`
    case 'steps': return Math.round(v).toLocaleString('en-US')
    case 'score': return `${v} / 5`
    default: return String(Math.round(v * 10) / 10)
  }
}

const which = { week: { names: ['week', 'This week', 'Last week'] }, month: { names: ['month', 'This month', 'Last month'] } }

/** The calendar period a report covers and the date to run the comparison "as of". */
function periodFor(scope, mode, today, weekStartsOn) {
  const start = scope === 'week' ? startOfWeek(today, weekStartsOn) : monthStart(today)
  if (mode === 'current') return { anchor: today, from: start, to: scope === 'week' ? addDays(start, 6) : monthEnd(today) }
  const end = addDays(start, -1) // the last day of the finished period
  const from = scope === 'week' ? startOfWeek(end, weekStartsOn) : monthStart(end)
  return { anchor: end, from, to: end }
}

const line = (m, ctx) => {
  if (m.cur == null) return null
  const ch = describeChange(m, (k, v) => fmtValue(k, v, ctx))
  const vs = m.verdict === 'unavailable' ? '' : ` (${ch.text}${m.prev != null ? `, was ${fmtValue(m.kind, m.prev, ctx)}` : ''})`
  return `- ${m.label}: **${fmtValue(m.kind, m.cur, ctx)}**${vs}`
}

const section = (title, metrics, ctx) => {
  const lines = metrics.map((m) => line(m, ctx)).filter(Boolean)
  return lines.length ? `## ${title}\n${lines.join('\n')}` : ''
}

const REPORT_SECTIONS = {
  weekly_progress: [['Career & Learning', 'learning'], ['Gym & Fitness', 'fitness'], ['Finance', 'finance'], ['Sleep & Health', 'health'], ['Routine & Habits', 'habits'], ['Time Audit', 'time']],
  monthly_finance: [['Finance', 'finance']],
  monthly_productivity: [['Career & Learning', 'learning'], ['Routine & Habits', 'habits'], ['Time Audit', 'time']],
  monthly_body: [['Gym & Fitness', 'fitness'], ['Sleep & Health', 'health']],
}

/**
 * @param report  'weekly_progress' | 'monthly_finance' | 'monthly_productivity' | 'monthly_body'
 * @param mode    'previous' (the last finished week/month) | 'current' (the week/month so far)
 * @param src     the engine's rows; `src.raw` holds every table by name
 * @param ctx     { today, tz, nowMs, weekStartsOn, currency }
 * @returns {{ title: string, body: string, headline: string, hasData: boolean, periodLabel: string }}
 */
export function buildReport(report, mode, src, ctx) {
  const def = reportDef(report)
  const scope = def?.scope ?? 'week'
  const { anchor, from, to } = periodFor(scope, mode, ctx.today, ctx.weekStartsOn ?? 1)
  const periodLabel = `${fmtDay(from, 'd MMM yyyy')} to ${fmtDay(to, 'd MMM yyyy')}`
  const title = `${def?.label ?? 'Report'}: ${from} to ${to}`
  const tn = buildThenNow(src.raw ?? {}, { preset: scope, today: anchor, tz: ctx.tz, nowMs: ctx.nowMs, weekStartsOn: ctx.weekStartsOn ?? 1 })
  const keys = (REPORT_SECTIONS[report] ?? []).map(([, g]) => g)
  const shown = tn.metrics.filter((m) => keys.includes(m.group))
  const hasData = shown.some((m) => m.cur != null)
  if (!hasData) return { title, body: '', headline: '', hasData: false, periodLabel }

  const parts = (REPORT_SECTIONS[report] ?? []).map(([name, g]) => section(name, tn.metrics.filter((m) => m.group === g), ctx))
  if (report === 'monthly_finance') {
    const top = tn.breakdowns.spending.filter((c) => c.cur != null && c.cur > 0).slice(0, 5)
    if (top.length) parts.push(`## Top spending categories\n${top.map((c) => `- ${c.label}: **${fmtValue('money', c.cur, ctx)}**${c.verdict === 'unavailable' ? '' : ` (${describeChange({ ...c, kind: 'money' }, (k, v) => fmtValue(k, v, ctx)).text})`}`).join('\n')}`)
  }
  const improved = shown.filter((m) => m.verdict === 'better').length
  const declined = shown.filter((m) => m.verdict === 'worse').length
  const headline = `${improved} better, ${declined} worse than ${which[scope].names[2].toLowerCase()}.`
  const note = '_Only what you recorded is included: a figure with nothing recorded is left out, never shown as zero. Written by your routine; edit or delete this note freely._'
  const body = [`# ${def.label}`, `**${periodLabel}**${tn.partial ? ' (so far)' : ''}, compared with ${fmtDay(tn.previous.from, 'd MMM')} to ${fmtDay(tn.previous.upto, 'd MMM yyyy')}.`, headline, ...parts.filter(Boolean), note].join('\n\n')
  return { title, body, headline, hasData: true, periodLabel }
}
