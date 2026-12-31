import { useMemo, useState } from 'react'
import { Bar, BarChart } from 'recharts'
import { ChevronLeft, ChevronRight, Clock, FileDown, FileSpreadsheet, Loader2 } from 'lucide-react'
import { Chart, C, grid, legend, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Panel } from '@/features/insights/parts'
import { periodFor, shiftAnchor } from '@lifetrack/core/insights'
import { rangeSummary, trendBuckets } from '@lifetrack/core/timeAudit'
import { fmtDay } from '@/lib/dates'
import { hoursOf, mins } from './format'
import { AnimatedValue } from '@/components/motion/primitives'

const SERIES = [
  { key: 'productive', name: 'Productive', color: 'var(--c-success)' },
  { key: 'other', name: 'Other tracked', color: 'var(--c-primary)' },
  { key: 'sleep', name: 'Sleep', color: '#6366f1' },
]

function Tile({ label, value, sub }) {
  return (
    <Card className="p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="lt-stat-value mt-1.5 text-[1.5rem] leading-tight tabular-nums">
        {typeof value === 'string' || typeof value === 'number' ? <AnimatedValue value={value} /> : value}
      </div>
      {sub && <div className="mt-1.5 text-xs text-muted-foreground">{sub}</div>}
    </Card>
  )
}

/** A week or a month: daily bars (productive, other, sleep), the weekly averages, and which categories took the time. */
export function RangeView({ kind, entries, categories, today, tz, weekStartsOn, nowMs, onCsv, onPdf, pdfBusy }) {
  const [offset, setOffset] = useState(0)
  const range = useMemo(() => periodFor(kind, shiftAnchor(kind, today, offset), weekStartsOn), [kind, today, offset, weekStartsOn])
  const future = range.from > today
  const sum = useMemo(
    () => (future ? null : rangeSummary(entries, range, tz, categories, { nowMs, today })),
    [future, entries, range, tz, categories, nowMs, today],
  )
  const label = kind === 'week' ? `${fmtDay(range.from, 'd MMM')} – ${fmtDay(range.to, 'd MMM yyyy')}` : fmtDay(range.from, 'MMMM yyyy')

  const daily = useMemo(
    () =>
      (sum?.rows ?? []).map((r) => ({
        label: fmtDay(r.date, kind === 'week' ? 'EEE d' : 'd'),
        productive: r.hasData ? hoursOf(r.productive) : null,
        other: r.hasData ? hoursOf(r.nonProductive) : null,
        sleep: r.hasData ? hoursOf(r.sleep) : null,
        total: r.hasData ? hoursOf(r.tracked) : null,
      })),
    [sum, kind],
  )
  const weekly = useMemo(
    () =>
      kind === 'month' && sum
        ? trendBuckets(sum.rows, 'week', weekStartsOn).map((b) => ({
            label: fmtDay(b.key, 'd MMM'),
            tracked: hoursOf(b.tracked),
            productive: hoursOf(b.productive),
            days: b.trackedDays,
          }))
        : [],
    [kind, sum, weekStartsOn],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label={`Previous ${kind}`} onClick={() => setOffset((o) => o - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[10rem] text-center text-sm font-medium tabular-nums" aria-live="polite">
            {label}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label={`Next ${kind}`}
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          {offset !== 0 && (
            <Button variant="ghost" size="sm" onClick={() => setOffset(0)}>
              Current
            </Button>
          )}
        </div>
        {sum?.hasData && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => onPdf(sum, label)} disabled={pdfBusy}>
              {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} PDF
            </Button>
            <Button variant="outline" size="sm" onClick={() => onCsv(sum)}>
              <FileSpreadsheet className="h-4 w-4" /> Daily CSV
            </Button>
          </div>
        )}
      </div>

      {!sum || !sum.hasData ? (
        <EmptyState
          icon={Clock}
          title={future ? 'This period has not started yet' : `Nothing logged this ${kind}`}
          description="Averages and charts only use days you logged something. Nothing is estimated for the others."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="time-range-tiles">
            <Tile label="Tracked" value={mins(sum.totals.tracked)} sub={`${sum.trackedDays} of ${sum.days} days logged`} />
            <Tile
              label="Productive"
              value={mins(sum.totals.productive)}
              sub={sum.productivityPct == null ? 'n/a' : `${sum.productivityPct}% of logged awake time`}
            />
            <Tile
              label="Average per logged day"
              value={mins(sum.avgPerTrackedDay.tracked)}
              sub={`${mins(sum.avgPerTrackedDay.productive)} productive`}
            />
            <Tile label="Sleep logged" value={mins(sum.totals.sleep)} sub={`${mins(sum.avgPerTrackedDay.sleep)} per logged day`} />
          </div>

          <Panel title="Day by day" hint="Hours logged each day. Days with nothing logged are left empty, not shown as zero.">
            <Chart height={240} summary={seriesSummary('Hours tracked per day', daily, 'total', ' h')}>
              <BarChart data={daily}>
                {grid()}
                {xAxis({ dataKey: 'label', interval: kind === 'month' ? 2 : 0 })}
                {yAxis({ width: 32, allowDecimals: false })}
                {tooltip({ formatter: (v, n) => [`${v} h`, n] })}
                {legend()}
                {SERIES.map((s, i) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    name={s.name}
                    stackId="d"
                    fill={s.color}
                    radius={i === SERIES.length - 1 ? [4, 4, 0, 0] : 0}
                    maxBarSize={32}
                  />
                ))}
              </BarChart>
            </Chart>
          </Panel>

          {weekly.length > 1 && (
            <Panel title="Week by week" hint="Average hours per logged day.">
              <Chart height={200} summary={seriesSummary('Average hours per logged day', weekly, 'tracked', ' h')}>
                <BarChart data={weekly}>
                  {grid()}
                  {xAxis({ dataKey: 'label' })}
                  {yAxis({ width: 32, allowDecimals: false })}
                  {tooltip({ formatter: (v, n) => [`${v} h`, n] })}
                  {legend()}
                  <Bar dataKey="tracked" name="Tracked" fill={C.mod} radius={[4, 4, 0, 0]} maxBarSize={36} />
                  <Bar dataKey="productive" name="Productive" fill="var(--c-success)" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </Chart>
            </Panel>
          )}

          <Panel title="Where the time went" hint="Categories ranked by logged time.">
            <ul className="space-y-3">
              {sum.byCategory.map((c) => {
                const share = sum.totals.tracked > 0 ? c.minutes / sum.totals.tracked : 0
                return (
                  <li key={c.key}>
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />
                        {c.label}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">
                        {mins(c.minutes)} · {Math.round(share * 100)}%
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted" role="presentation">
                      <div className="h-full rounded-full" style={{ width: `${Math.max(2, share * 100)}%`, background: c.color }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          </Panel>
        </>
      )}
    </div>
  )
}
