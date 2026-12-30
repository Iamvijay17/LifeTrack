import { useMemo, useState } from 'react'
import { Bar, BarChart, Line, LineChart, ReferenceLine } from 'recharts'
import {
  BUCKET_NOTE,
  HEALTH_RANGES,
  bucketOf,
  healthRange,
  healthSeries,
  qualitySummary,
  rangeSummary,
  weightAverages,
} from '@lifetrack/core/healthTracking'
import { SLEEP_QUALITY_LABELS, startOfWeek } from '@lifetrack/utils'
import { Chart, C, grid, tooltip, xAxis, yAxis, seriesSummary, G } from '@/components/shared/charts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { fmtDay, fmtDuration, fmtMl } from '@/lib/dates'
import { plural } from '@/lib/format'
import { SleepFacts } from './SleepFacts'

const OPTIONS = HEALTH_RANGES.map((r) => ({ value: r.value, label: r.short }))

function MetricCard({ title, note, children }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** Nights side by side by rating: the person's own records, not a claim that one thing causes another. */
function QualityComparison({ summary }) {
  if (!summary.rated) return null
  if (!summary.enough)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        Rate a few more nights to compare quality with sleep length and energy ({summary.rated} of 5 so far).
      </p>
    )
  return (
    <div className="mt-3 border-t border-border pt-3">
      <table className="w-full text-left text-xs tabular-nums">
        <caption className="sr-only">Average sleep and energy for each sleep quality rating</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">Quality</th>
            <th className="font-medium">Nights</th>
            <th className="font-medium">Avg sleep</th>
            <th className="font-medium">Avg energy</th>
          </tr>
        </thead>
        <tbody>
          {summary.byQuality.map((g) => (
            <tr key={g.quality}>
              <th scope="row" className="py-1 font-normal">
                {SLEEP_QUALITY_LABELS[g.quality - 1]}
              </th>
              <td>{g.nights}</td>
              <td>{g.avgMinutes == null ? '—' : fmtDuration(g.avgMinutes)}</td>
              <td>{g.avgEnergy == null ? '—' : `${g.avgEnergy} / 5`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted-foreground">These show what happened together, not what caused what.</p>
    </div>
  )
}

/** Sleep, sleep quality, water, steps, energy and weight over a chosen range. */
export function HealthCharts({ logs, workouts, today, weekStartsOn, waterGoal, stepsGoal, sleepGoal, targetKg, consistency, energy }) {
  const [rangeKey, setRangeKey] = useState('7d')
  const [custom, setCustom] = useState(() => healthRange('30d', today))
  const range = useMemo(() => healthRange(rangeKey, today, custom), [rangeKey, today, custom])
  const bucket = bucketOf(range.days)
  const rows = useMemo(() => healthSeries(logs, { ...range, workouts, weekStartsOn }), [logs, workouts, weekStartsOn, range])
  const summary = useMemo(() => rangeSummary(logs, { ...range, workouts, goalMinutes: sleepGoal }), [logs, workouts, range, sleepGoal])
  const quality = useMemo(() => qualitySummary(logs.filter((h) => h.log_date >= range.from && h.log_date <= range.to)), [logs, range])
  // In daily view the weekly average runs through the weigh-ins, so one reading doesn't look like a change.
  const weightRows = useMemo(() => {
    if (bucket !== 'day') return rows
    const weeks = new Map(weightAverages(logs, { weekStartsOn }).map((w) => [w.start, w.kg]))
    return rows.map((r) => ({ ...r, average: weeks.get(startOfWeek(r.d, weekStartsOn)) ?? null }))
  }, [rows, bucket, logs, weekStartsOn])
  const preset = HEALTH_RANGES.find((r) => r.value === rangeKey)
  const span = rangeKey === 'custom' ? `${fmtDay(range.from, 'd MMM yyyy')} – ${fmtDay(range.to, 'd MMM yyyy')}` : `last ${preset.label}`
  const per = bucket === 'day' ? null : BUCKET_NOTE[bucket]
  const note = (m, text) => (summary[m].average == null ? per : `avg ${text(summary[m].average)}${per ? ' · weekly or monthly' : ''}`)
  const count = (key) => weightRows.filter((r) => r[key] != null).length
  const x = xAxis({ dataKey: 'label', minTickGap: 12 })

  return (
    <div className="space-y-4 lg:col-span-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented aria-label="Chart range" value={rangeKey} onChange={setRangeKey} options={OPTIONS} />
        {rangeKey === 'custom' && (
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="w-36"
              value={custom.from}
              max={today}
              onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))}
            />
            <span className="text-muted-foreground">→</span>
            <Input
              type="date"
              aria-label="To"
              className="w-36"
              value={custom.to}
              max={today}
              onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))}
            />
          </div>
        )}
        {per && <span className="text-xs text-muted-foreground">Bars show the {per}.</span>}
      </div>
      <MetricCard title={`Sleep — ${span} (hours)`}>
        <Chart
          height={190}
          empty={rows.every((r) => r.sleep == null)}
          emptyText="Log bedtime and wake-up time to see your sleep."
          summary={seriesSummary('Hours slept', rows, 'sleep', ' h')}
        >
          <BarChart data={rows}>
            {grid()}
            {x}
            {yAxis({ domain: [0, 12], ticks: [0, 4, 8, 12] })}
            {tooltip({ formatter: (v) => [`${v} h`, 'Sleep'] })}
            <Bar dataKey="sleep" fill={G.mod} radius={[6, 6, 2, 2]} />
            <ReferenceLine y={sleepGoal / 60} stroke={C.success} strokeDasharray="4 4" />
          </BarChart>
        </Chart>
        {summary.sleep.days > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            In this range: average {fmtDuration(summary.sleep.average * 60)} over {plural(summary.sleep.days, 'night')}, goal met on{' '}
            {summary.nightsMetGoal}.
          </p>
        )}
        <p className="mt-3 text-xs font-medium text-muted-foreground">Regularity, last 14 logged days</p>
        <SleepFacts c={consistency} goalMinutes={sleepGoal} energy={energy} />
      </MetricCard>
      <MetricCard title="Sleep quality (1–5)" note={quality.average != null ? `avg ${quality.average} / 5` : null}>
        <Chart
          height={150}
          empty={rows.every((r) => r.quality == null)}
          emptyText="Rate your sleep in the daily log to see it here."
          summary={seriesSummary('Sleep quality out of 5', rows, 'quality')}
        >
          <LineChart data={rows}>
            {x}
            {yAxis({ domain: [1, 5], ticks: [1, 2, 3, 4, 5], interval: 0 })}
            {tooltip({ formatter: (v) => [`${v} / 5`, 'Quality'] })}
            <Line type="monotone" dataKey="quality" stroke={C.mod} strokeWidth={2.5} dot={{ r: 2.5 }} connectNulls />
          </LineChart>
        </Chart>
        <QualityComparison summary={quality} />
      </MetricCard>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <MetricCard title="Water (ml)" note={note('water', fmtMl)}>
          <Chart
            height={150}
            empty={rows.every((r) => r.water == null)}
            emptyText="No water logged in this range."
            summary={seriesSummary('Water', rows, 'water', ' ml')}
          >
            <BarChart data={rows}>
              {x}
              {tooltip({ formatter: (v) => [fmtMl(v), 'Water'] })}
              {waterGoal > 0 && <ReferenceLine y={waterGoal} stroke={C.success} strokeDasharray="4 4" />}
              <Bar dataKey="water" fill={G.mod} radius={[6, 6, 2, 2]} />
            </BarChart>
          </Chart>
        </MetricCard>
        <MetricCard title="Steps" note={note('steps', (v) => v.toLocaleString('en-IN'))}>
          <Chart
            height={150}
            empty={rows.every((r) => r.steps == null)}
            emptyText="No steps in this range."
            summary={seriesSummary('Steps', rows, 'steps')}
          >
            <BarChart data={rows}>
              {x}
              {tooltip({ formatter: (v) => [v.toLocaleString('en-IN'), 'Steps (incl. cardio estimate)'] })}
              {stepsGoal > 0 && <ReferenceLine y={stepsGoal} stroke={C.success} strokeDasharray="4 4" />}
              <Bar dataKey="steps" fill={G.mod} radius={[6, 6, 2, 2]} />
            </BarChart>
          </Chart>
        </MetricCard>
        <MetricCard title="Energy (1–5)" note={note('energy', (v) => `${v} / 5`)}>
          <Chart
            height={150}
            empty={rows.every((r) => r.energy == null)}
            emptyText="No energy ratings in this range."
            summary={seriesSummary('Energy out of 5', rows, 'energy')}
          >
            <LineChart data={rows}>
              {x}
              {yAxis({ domain: [1, 5], ticks: [1, 2, 3, 4, 5], interval: 0 })}
              {tooltip({ formatter: (v) => [`${v} / 5`, 'Energy'] })}
              <Line type="monotone" dataKey="energy" stroke={C.mod} strokeWidth={2.5} dot={{ r: 2.5 }} connectNulls />
            </LineChart>
          </Chart>
        </MetricCard>
        <MetricCard title="Weight trend (kg)" note={bucket === 'day' ? 'dashed: weekly average' : null}>
          <Chart
            summary={seriesSummary('Weight', weightRows, 'weight', ' kg')}
            height={150}
            empty={count('weight') < 2}
            emptyText="Log weight on two or more days in this range."
          >
            <LineChart data={weightRows}>
              {x}
              {yAxis({
                domain: [(min) => Math.floor(Math.min(min, targetKg ?? min) - 1), (max) => Math.ceil(Math.max(max, targetKg ?? max) + 1)],
              })}
              {tooltip({ formatter: (v, name) => [`${v} kg`, name === 'average' ? 'Weekly average' : 'Weight'] })}
              {targetKg != null && <ReferenceLine y={targetKg} stroke={C.success} strokeDasharray="4 4" />}
              <Line type="monotone" dataKey="weight" stroke={C.mod} strokeWidth={2.5} dot={{ r: 2.5 }} connectNulls />
              {bucket === 'day' && (
                <Line type="monotone" dataKey="average" stroke={C.success} strokeDasharray="4 4" dot={false} connectNulls />
              )}
            </LineChart>
          </Chart>
        </MetricCard>
      </div>
    </div>
  )
}
