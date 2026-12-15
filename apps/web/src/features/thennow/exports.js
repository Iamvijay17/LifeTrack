import { toCsv } from '@/services/csv'
import { renderPdf } from '@/services/pdf'
import { stampInTz } from '@/features/reports/pdf/buildReportPdf'
import { fmtDay } from '@/lib/dates'
import { UNIT_NAME, VERDICT_WORD, changeOf, describePeriods, formatValue } from './format'

/** Raw numbers for spreadsheets: rates as percentages, money in major units, blank for "no data". */
const raw = (kind, v) =>
  v == null ? '' : kind === 'rate' ? Math.round(v * 1000) / 10 : kind === 'money' ? (v / 100).toFixed(2) : Math.round(v * 100) / 100

export const thenNowFilename = (result, ext) =>
  `lifetrack-then-vs-now-${result.preset}-${result.ranges.current.from}_to_${result.ranges.current.to}.${ext}`

const BREAKDOWN_TITLES = {
  spending: ['Spending by category', 'money'],
  study: ['Study time by topic', 'minutes'],
  workouts: ['Workouts by type', 'count'],
  habits: ['Completion by habit', 'rate'],
  time: ['Time per tracked day by category', 'minutes'],
}

const headerRows = (result, currency) => {
  const p = describePeriods(result)
  return [
    ['LifeTrack Then vs Now', result.label],
    [`${p.names[0]} (now)`, p.cur],
    [`${p.names[1]} (then)`, p.prev],
    ['Days compared on each side', p.prevDays ? `${p.curDays} and ${p.prevDays}` : 'nothing to compare'],
    ['Note', p.note || 'Complete periods.'],
    [
      'Note',
      `Blank cells mean no data; 0 means it was recorded and is zero. A change from zero is "new", with no percentage. Money is in ${currency} (major units).`,
    ],
  ]
}

/** One CSV: the periods, every metric with its verdict, the category tables and the six-month history. */
export function thenNowToCsv(result, { currency = 'INR', hidden = () => false } = {}) {
  const parts = []
  const table = (rows, columns) => parts.push(toCsv(rows, columns), '')
  table(headerRows(result, currency), [
    { header: 'Item', value: (r) => r[0] },
    { header: 'Value', value: (r) => r[1] },
  ])
  parts.push('Metrics')
  const metrics = result.metrics.filter((m) => !hidden(m))
  table(metrics, [
    { header: 'Area', value: (m) => result.groups.find((g) => g.key === m.group)?.label },
    { header: 'Metric', value: (m) => m.label },
    { header: 'Unit', value: (m) => UNIT_NAME[m.kind] ?? m.kind },
    { header: 'Then', value: (m) => raw(m.kind, m.prev) },
    { header: 'Now', value: (m) => raw(m.kind, m.cur) },
    { header: 'Change', value: (m) => (m.diff == null ? '' : raw(m.kind, m.diff)) },
    // Never a percentage against zero: the cell is blank and the verdict column says the figure is new.
    { header: 'Change %', value: (m) => (m.pct == null || m.fromZero ? '' : Math.round(m.pct * 1000) / 10) },
    { header: 'Result', value: (m) => (m.fromZero ? `${VERDICT_WORD[m.verdict]} (new, was zero)` : VERDICT_WORD[m.verdict]) },
    { header: 'Why not available', value: (m) => (m.verdict === 'unavailable' ? m.reason : '') },
  ])
  for (const [key, rows] of Object.entries(result.breakdowns)) {
    if (!rows.length || !rows.some((r) => r.verdict !== 'unavailable')) continue
    const [title, kind] = BREAKDOWN_TITLES[key]
    parts.push(title)
    table(rows, [
      { header: 'Item', value: (r) => r.label },
      { header: 'Then', value: (r) => raw(kind, r.prev) },
      { header: 'Now', value: (r) => raw(kind, r.cur) },
      { header: 'Change', value: (r) => (r.diff == null ? '' : raw(kind, r.diff)) },
    ])
  }
  parts.push('Last 6 months')
  table(result.history, [
    { header: 'Month', value: (h) => h.month + (h.partial ? ' (so far)' : '') },
    ...metrics.map((m) => ({
      header: `${result.groups.find((g) => g.key === m.group)?.label}: ${m.label} (${UNIT_NAME[m.kind] ?? m.kind})`,
      value: (h) => raw(m.kind, h.values[m.key]),
    })),
  ])
  return parts.join('\r\n')
}

/** The PDF spec (see services/pdf/engine.js). `money` formats minor units in the user's currency. */
export function thenNowPdfSpec(result, { money, currency = 'INR', timezone = 'Asia/Kolkata', now = new Date(), hidden = () => false }) {
  const p = describePeriods(result)
  const blocks = []
  const s = result.summary
  blocks.push({ type: 'heading', text: 'At a glance' })
  blocks.push({
    type: 'kpis',
    items: [
      { label: 'Comparable', value: String(s.comparable), sub: `${s.unavailable} not available` },
      { label: 'Better', value: String(s.better), sub: 'moved the right way' },
      { label: 'Worse', value: String(s.worse), sub: 'moved the wrong way' },
      { label: 'Steady or neutral', value: String(s.same + s.changed) },
    ],
  })
  blocks.push({ type: 'note', text: `Then: ${p.prev}. Now: ${p.cur}.${p.note ? ` ${p.note}` : ''}` })
  blocks.push({
    type: 'note',
    text: 'A dash means no data was recorded; 0 means it was recorded and is zero. A change from zero is shown as "New", never as a percentage.',
  })
  for (const g of result.groups) {
    const rows = g.metrics.filter((m) => !hidden(m))
    if (!rows.length) continue
    blocks.push({ type: 'heading', text: `${g.label} · ${g.trend === 'unavailable' ? 'nothing to compare' : g.trend}` })
    blocks.push({
      type: 'table',
      columns: [
        { header: 'Metric', width: 3 },
        { header: p.names[1], width: 2, align: 'right' },
        { header: p.names[0], width: 2, align: 'right' },
        { header: 'Change', width: 2, align: 'right' },
      ],
      rows: rows.map((m) => [
        m.label,
        formatValue(m.kind, m.prev, money),
        formatValue(m.kind, m.cur, money),
        m.verdict === 'unavailable'
          ? 'n/a'
          : `${changeOf(m, money).text}${m.verdict === 'better' || m.verdict === 'worse' ? ` (${VERDICT_WORD[m.verdict].toLowerCase()})` : ''}`,
      ]),
    })
  }
  for (const [key, rows] of Object.entries(result.breakdowns)) {
    if (!rows.length || !rows.some((r) => r.verdict !== 'unavailable')) continue
    const [title, kind] = BREAKDOWN_TITLES[key]
    blocks.push({ type: 'heading', text: title })
    blocks.push({
      type: 'table',
      columns: [
        { header: 'Item', width: 3 },
        { header: p.names[1], width: 2, align: 'right' },
        { header: p.names[0], width: 2, align: 'right' },
        { header: 'Change', width: 2, align: 'right' },
      ],
      rows: rows
        .slice(0, 12)
        .map((r) => [r.label, formatValue(kind, r.prev, money), formatValue(kind, r.cur, money), changeOf({ ...r, kind }, money).text]),
    })
  }
  const cols = ['studyMinutes', 'workouts', 'expense', 'habitRate', 'sleep']
    .map((k) => result.metrics.find((m) => m.key === k))
    .filter((m) => m && !hidden(m))
  if (cols.length) {
    blocks.push({ type: 'heading', text: 'Last 6 months' })
    blocks.push({
      type: 'table',
      columns: [{ header: 'Month', width: 2 }, ...cols.map((m) => ({ header: m.label, width: 2, align: 'right' }))],
      rows: result.history.map((h) => [
        `${fmtDay(`${h.month}-01`, 'MMM yyyy')}${h.partial ? ' *' : ''}`,
        ...cols.map((m) => formatValue(m.kind, h.values[m.key], money)),
      ]),
    })
    blocks.push({ type: 'note', text: '* month still in progress.' })
  }
  const title = `LifeTrack Then vs Now · ${result.label}`
  return {
    title,
    subtitle: 'Your progress against the period before, from your own records',
    meta: [
      { label: `Now (${p.names[0]})`, value: p.cur },
      { label: `Then (${p.names[1]})`, value: p.prev },
      { label: 'Currency', value: currency },
    ],
    generated: `Generated ${stampInTz(now, timezone)}`,
    footer: `LifeTrack Then vs Now · ${result.label}`,
    runningHead: title,
    keywords: ['LifeTrack', 'then vs now', result.preset],
    blocks,
  }
}

export const thenNowToPdf = (result, opts, render = { onProgress: undefined, fontBytes: undefined }) =>
  renderPdf(thenNowPdfSpec(result, opts), render)
