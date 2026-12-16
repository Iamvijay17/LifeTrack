import { toCsv } from '@/services/csv'
import { renderPdf } from '@/services/pdf'
import { stampInTz } from '@/features/reports/pdf/buildReportPdf'
import { entriesToRows, summaryToRows } from '@lifetrack/core/timeAudit'
import { fmtDay } from '@/lib/dates'
import { mins } from './format'

/** A table of rows with a header row first (what core's builders return) as CSV text. */
export const rowsToCsv = (rows) =>
  toCsv(
    rows.slice(1),
    rows[0].map((header, i) => ({ header, value: (r) => r[i] })),
  )

/** The whole log, one line per entry. */
export const logCsv = (entries, tz, categories, nowMs) => rowsToCsv(entriesToRows(entries, tz, categories, nowMs))
/** One line per day of a week or month. */
export const summaryCsv = (summary) => rowsToCsv(summaryToRows(summary))

export const logFilename = (today) => `lifetrack-time-log-${today}.csv`
export const summaryFilename = (range, ext = 'csv') => `lifetrack-time-${range.from}_to_${range.to}.${ext}`

/**
 * The PDF spec for a week or a month (see services/pdf/engine.js). Untracked time is reported separately and never called wasted;
 * days with nothing logged show a dash.
 */
export function timePdfSpec(summary, { label, timezone = 'Asia/Kolkata', now = new Date() }) {
  const { totals: t, avgPerTrackedDay: a } = summary
  const blocks = [
    { type: 'heading', text: 'At a glance' },
    {
      type: 'kpis',
      items: [
        { label: 'Tracked', value: mins(t.tracked), sub: `${summary.trackedDays} of ${summary.days} days logged` },
        {
          label: 'Productive',
          value: mins(t.productive),
          sub: summary.productivityPct == null ? 'n/a' : `${summary.productivityPct}% of awake time`,
        },
        { label: 'Sleep', value: mins(t.sleep), sub: `${mins(a.sleep)} per logged day` },
        { label: 'Average per logged day', value: mins(a.tracked) },
      ],
    },
    {
      type: 'note',
      text: 'Time nobody logged is not counted as wasted or as anything else. Averages use only the days with entries; a dash means no entry.',
    },
  ]
  if (summary.byCategory.length) {
    blocks.push({ type: 'heading', text: 'Where the time went' })
    blocks.push({
      type: 'bars',
      items: summary.byCategory.map((c) => ({
        label: c.label,
        value: t.tracked > 0 ? c.minutes / t.tracked : 0,
        text: `${mins(c.minutes)} (${t.tracked > 0 ? Math.round((c.minutes / t.tracked) * 100) : 0}%)`,
      })),
    })
  }
  blocks.push({ type: 'heading', text: 'Day by day' })
  blocks.push({
    type: 'table',
    columns: [
      { header: 'Day', width: 3 },
      { header: 'Tracked', width: 2, align: 'right' },
      { header: 'Productive', width: 2, align: 'right' },
      { header: 'Sleep', width: 2, align: 'right' },
      { header: 'Not logged', width: 2, align: 'right' },
    ],
    rows: summary.rows.map((r) => [
      fmtDay(r.date, 'EEE d MMM'),
      r.hasData ? mins(r.tracked) : '—',
      r.hasData ? mins(r.productive) : '—',
      r.hasData ? mins(r.sleep) : '—',
      r.hasData ? mins(r.untracked) : '—',
    ]),
  })
  const title = 'LifeTrack Time Audit'
  return {
    title,
    subtitle: label,
    meta: [
      { label: 'Period', value: `${fmtDay(summary.range.from, 'd MMM yyyy')} – ${fmtDay(summary.range.to, 'd MMM yyyy')}` },
      { label: 'Days logged', value: `${summary.trackedDays} of ${summary.days}` },
    ],
    generated: `Generated ${stampInTz(now, timezone)}`,
    footer: `${title} · ${label}`,
    runningHead: `${title} · ${label}`,
    keywords: ['LifeTrack', 'time audit'],
    blocks,
  }
}

export const timeToPdf = (summary, opts, render = { onProgress: undefined, fontBytes: undefined }) =>
  renderPdf(timePdfSpec(summary, opts), render)
