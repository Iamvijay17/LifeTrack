import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  Clock3,
  Dumbbell,
  GraduationCap,
  HeartPulse,
  Info,
  LineChart as LineChartIcon,
  Minus,
  Repeat2,
  Wallet,
} from 'lucide-react'
import { Bar, BarChart, Line, LineChart } from 'recharts'
import { alignedDays } from '@lifetrack/core/thenNow'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { Chart, C, grid, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { LockedCard } from '@/features/security/ModuleUnlock'
import { fmtDay } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { TREND_WORD, VERDICT_WORD, changeOf, formatValue } from './format'
import { AnimatedValue } from '@/components/motion/primitives'

export const GROUP_ICON = {
  learning: GraduationCap,
  fitness: Dumbbell,
  finance: Wallet,
  health: HeartPulse,
  habits: Repeat2,
  time: Clock3,
}

const TONE = {
  good: 'text-success bg-success/10',
  bad: 'text-danger bg-danger/10',
  muted: 'text-muted-foreground bg-muted',
}
const TREND_TONE = {
  improving: 'text-success bg-success/10',
  declining: 'text-danger bg-danger/10',
  mixed: 'text-foreground bg-muted',
  unavailable: 'text-muted-foreground bg-muted',
}

/** "+12%" / "New: 3" with an arrow and a word, so better and worse never depend on colour alone. */
export function ChangeBadge({ m, money, className }) {
  const c = changeOf(m, money)
  const unavailable = m.verdict === 'unavailable'
  const Icon = unavailable || m.verdict === 'same' ? Minus : m.diff > 0 ? ArrowUpRight : ArrowDownRight
  const word = VERDICT_WORD[m.verdict]
  return (
    <span
      data-testid="change-badge"
      data-verdict={m.verdict}
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
        TONE[c.tone],
        className,
      )}
    >
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <Icon className="h-3 w-3 shrink-0" aria-hidden />
        <span>{c.text}</span>
      </span>
      {!unavailable && word !== c.text && <span className="font-normal">· {word}</span>}
    </span>
  )
}

/** The two figures as thin bars on one scale, so the size of the change is visible at a glance. */
function PairBars({ prev, cur }) {
  if (prev == null || cur == null || prev < 0 || cur < 0) return null
  const max = Math.max(prev, cur)
  if (max === 0) return null
  return (
    <div aria-hidden className="mt-2 space-y-1">
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-muted-foreground/40" style={{ width: `${Math.max(2, (prev / max) * 100)}%` }} />
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-[rgb(var(--mod))]" style={{ width: `${Math.max(2, (cur / max) * 100)}%` }} />
      </div>
    </div>
  )
}

/** One metric: now, then, how it changed, and why when it cannot be compared. */
export function MetricCard({ m, money, names, lockedBy, onChart, selected }) {
  const unavailable = m.verdict === 'unavailable'
  return (
    <Card
      data-testid={`metric-${m.key}`}
      data-verdict={m.verdict}
      className={cn('flex flex-col p-4', selected && 'ring-2 ring-primary/50')}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="min-w-0 text-xs font-medium text-muted-foreground">{m.label}</h4>
        {m.hint && (
          <span
            title={m.hint}
            className="shrink-0 text-muted-foreground"
            tabIndex={0}
            role="img"
            aria-label={`About ${m.label}: ${m.hint}`}
          >
            <Info className="h-3.5 w-3.5" aria-hidden />
          </span>
        )}
      </div>
      {lockedBy ? (
        <p className="mt-2 text-sm text-muted-foreground">Locked. Unlock this module to see the figure.</p>
      ) : unavailable ? (
        <>
          <div className="lt-stat-value mt-1.5 text-[1.5rem] leading-tight text-muted-foreground tabular-nums">
            <AnimatedValue value={formatValue(m.kind, m.cur, money)} />
          </div>
          {m.cur != null && (
            <div className="mt-1 text-xs text-muted-foreground tabular-nums">
              {names[1]}: <span aria-label="no data">—</span>
            </div>
          )}
          <p data-testid="unavailable-reason" className="mt-1 text-xs text-muted-foreground">
            {m.reason || 'Not enough records to compare.'}
          </p>
        </>
      ) : (
        <>
          <div
            className="lt-stat-value mt-1.5 text-[1.5rem] leading-tight tabular-nums"
            aria-label={`${names[0]}: ${formatValue(m.kind, m.cur, money)}`}
          >
            <AnimatedValue value={formatValue(m.kind, m.cur, money)} />
          </div>
          <div className="mt-1 text-xs text-muted-foreground tabular-nums">
            {names[1]}: <span className="text-foreground/80">{formatValue(m.kind, m.prev, money)}</span>
          </div>
          <div className="mt-2">
            <ChangeBadge m={m} money={money} />
          </div>
          {!m.signed && m.kind !== 'rate' && <PairBars prev={m.prev} cur={m.cur} />}
          {m.good == null && <p className="mt-1.5 text-[11px] text-muted-foreground">Neither direction is better or worse.</p>}
        </>
      )}
      {!unavailable && !lockedBy && onChart && (
        <button
          type="button"
          onClick={() => onChart(m.key)}
          aria-label={`Chart ${m.label}`}
          className="mt-3 inline-flex items-center gap-1 self-start rounded-md text-[11px] font-medium text-mod-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary"
        >
          <LineChartIcon className="h-3 w-3" aria-hidden /> Chart
        </button>
      )}
    </Card>
  )
}

/** The headline counts. */
export function SummaryStrip({ summary, periods }) {
  const tiles = [
    {
      key: 'comparable',
      label: 'Comparable',
      value: summary.comparable,
      sub: `of ${summary.comparable + summary.unavailable} figures`,
      cls: '',
    },
    { key: 'better', label: 'Better', value: summary.better, sub: 'moved the right way', cls: 'text-success' },
    { key: 'worse', label: 'Worse', value: summary.worse, sub: 'moved the wrong way', cls: 'text-danger' },
    { key: 'steady', label: 'Steady or neutral', value: summary.same + summary.changed, sub: 'no change, or no right direction', cls: '' },
    { key: 'unavailable', label: 'Not available', value: summary.unavailable, sub: 'no data on one side', cls: 'text-muted-foreground' },
  ]
  return (
    <section aria-label="Summary" data-testid="then-now-summary">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {tiles.map((t) => (
          <Card key={t.key} className="p-4" data-testid={`summary-${t.key}`}>
            <div className="text-xs font-medium text-muted-foreground">{t.label}</div>
            <div className={cn('lt-stat-value mt-1.5 text-[1.75rem] leading-tight tabular-nums', t.cls)}>
              {typeof t.value === 'string' || typeof t.value === 'number' ? <AnimatedValue value={t.value} /> : t.value}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{t.sub}</div>
          </Card>
        ))}
      </div>
      {summary.comparable > 0 && (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="summary-sentence">
          {periods.names[0]} against {periods.names[1].toLowerCase()}: {summary.better} of {summary.comparable} comparable figures got
          better and {summary.worse} got worse.
        </p>
      )}
    </section>
  )
}

/** The two periods with their exact dates, and the partial-period note. */
export function PeriodBanner({ periods }) {
  const side = (name, dates, days, then) => (
    <div className="min-w-0 flex-1 rounded-xl border border-border bg-surface-2/50 px-4 py-3">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <CalendarClock className="h-3.5 w-3.5" aria-hidden /> {then ? 'Then' : 'Now'} · {name}
      </div>
      <div className="mt-1 text-sm font-semibold tabular-nums" data-testid={then ? 'then-dates' : 'now-dates'}>
        {dates}
      </div>
      {days > 0 && (
        <div className="text-xs text-muted-foreground">
          {days} {days === 1 ? 'day' : 'days'} counted
        </div>
      )}
    </div>
  )
  return (
    <section aria-label="Periods compared" className="space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
        {side(periods.names[1], periods.prev, periods.prevDays, true)}
        <div aria-hidden className="hidden items-center text-muted-foreground sm:flex">
          <ArrowRight className="h-4 w-4" />
        </div>
        {side(periods.names[0], periods.cur, periods.curDays, false)}
      </div>
      {periods.note && (
        <p role="note" data-testid="partial-note" className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {periods.note}
        </p>
      )}
    </section>
  )
}

// --------------------------------------------------------------------------------------------------------------- breakdowns
const BREAKDOWNS = {
  finance: { key: 'spending', title: 'Spending by category', kind: 'money', col: 'Category' },
  learning: { key: 'study', title: 'Study time by topic', kind: 'minutes', col: 'Topic' },
  fitness: { key: 'workouts', title: 'Workouts by type', kind: 'count', col: 'Type', word: (t) => t.charAt(0).toUpperCase() + t.slice(1) },
  habits: { key: 'habits', title: 'Completion by habit', kind: 'rate', col: 'Habit' },
  time: { key: 'time', title: 'Time per tracked day by category', kind: 'minutes', col: 'Category' },
}
const ROWS = 8

export function BreakdownTable({ group, rows, money, names }) {
  const def = BREAKDOWNS[group]
  const [all, setAll] = useState(false)
  if (!def || !rows?.length) return null
  const comparable = rows.some((r) => r.verdict !== 'unavailable')
  const shown = all ? rows : rows.slice(0, ROWS)
  return (
    <div className="mt-4" data-testid={`breakdown-${def.key}`}>
      <h4 className="mb-2 text-sm font-semibold">{def.title}</h4>
      {!comparable ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          No earlier records to compare with, so the categories are not listed side by side.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <caption className="sr-only">
              {def.title}: {names[1]} against {names[0]}
            </caption>
            <thead className="bg-surface-2/60 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {def.col}
                </th>
                <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                  {names[1]}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {names[0]}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Change
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.map((r) => (
                <tr key={r.label}>
                  <th scope="row" className="px-3 py-2 text-left font-normal sm:max-w-[14rem] sm:truncate">
                    {def.word ? def.word(r.label) : r.label}
                  </th>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground sm:table-cell">
                    {formatValue(def.kind, r.prev, money)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatValue(def.kind, r.cur, money)}
                    <span className="block text-xs text-muted-foreground sm:hidden">was {formatValue(def.kind, r.prev, money)}</span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <ChangeBadge
                      m={{ ...r, kind: def.kind }}
                      money={money}
                      className="max-sm:max-w-[7rem] max-sm:flex-wrap max-sm:justify-end max-sm:gap-y-0" // the word goes under the figure
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > ROWS && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2 rounded-md text-xs font-medium text-mod-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary"
        >
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  )
}

// ------------------------------------------------------------------------------------------------------------------ groups
/** One module's section: its cards, the trend headline, a way into the module, and its category table. */
export function GroupSection({ group, money, names, lockedModule, metricLocked, breakdown, onChart, selectedKey, to }) {
  const Icon = GROUP_ICON[group.key] ?? Briefcase
  const wholeLocked = lockedModule && group.metrics.every((m) => metricLocked(m))
  return (
    <section aria-labelledby={`grp-${group.key}`} data-module={group.key} data-testid={`group-${group.key}`} className="scroll-mt-20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="lt-icon-tile h-9 w-9 rounded-xl">
            <Icon className="h-4 w-4" aria-hidden />
          </span>
          <h3 id={`grp-${group.key}`} className="text-base font-semibold tracking-tight">
            {group.label}
          </h3>
          <span
            data-testid={`trend-${group.key}`}
            className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-medium', TREND_TONE[group.trend])}
          >
            {wholeLocked ? 'Locked' : TREND_WORD[group.trend]}
            {!wholeLocked && group.trend !== 'unavailable' && ` · ${group.better} better, ${group.worse} worse`}
          </span>
        </div>
        <Link
          to={to}
          className="inline-flex items-center gap-1 rounded-md text-sm font-medium text-mod-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary"
        >
          Open {group.label} <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
      {wholeLocked ? (
        <LockedCard module={lockedModule} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.metrics.map((m) => (
              <MetricCard
                key={m.key}
                m={m}
                money={money}
                names={names}
                lockedBy={metricLocked(m)}
                onChart={onChart}
                selected={selectedKey === m.key}
              />
            ))}
          </div>
          {breakdown && <BreakdownTable group={group.key} rows={breakdown} money={money} names={names} />}
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------------------------------------------------------------ explore
const DAILY_KEY = {
  studyMinutes: 'studyMin',
  workouts: 'workouts',
  workoutMinutes: 'workoutMin',
  income: 'income',
  expense: 'expense',
  savings: 'savings',
  habitsDone: 'habitsDone',
  sleep: 'sleepMin',
}
const MAX_DAILY_DAYS = 93

/** A y-axis tick in the metric's own unit. */
const tick = (kind) => (v) =>
  kind === 'minutes'
    ? `${Math.round(v / 6) / 10}h`
    : kind === 'money'
      ? `${Math.abs(v) >= 100000 ? `${Math.round(v / 10000) / 10}k` : Math.round(v / 100)}`
      : kind === 'rate'
        ? `${Math.round(v * 100)}%`
        : kind === 'ml'
          ? `${Math.round(v / 100) / 10}L`
          : `${Math.round(v * 10) / 10}`

/**
 * One metric in depth: Then and Now as grouped bars, the days of both periods lined up, and the last six months.
 * Only metrics that can be compared are offered; the six-month line shows gaps where nothing had been recorded.
 */
export function ExplorePanel({ result, money, groupedMetrics, selected, onSelect }) {
  const [view, setView] = useState('bars')
  const m = groupedMetrics.flatMap((g) => g.metrics).find((x) => x.key === selected) ?? null
  const names = result.names
  const dailyKey = m ? DAILY_KEY[m.key] : null
  const dailyRows = useMemo(() => {
    if (!m || !dailyKey || result.ranges.current.days > MAX_DAILY_DAYS) return []
    const cur = new Map(result.current.m.daily.map((d) => [d.date, d[dailyKey]]))
    const prev = new Map(result.previous.m.daily.map((d) => [d.date, d[dailyKey]]))
    return alignedDays(result.ranges).map((d) => ({
      label: `Day ${d.i + 1}`,
      curDate: d.current,
      prevDate: d.previous,
      cur: cur.get(d.current) ?? null,
      prev: d.previous ? (prev.get(d.previous) ?? null) : null,
    }))
  }, [m, dailyKey, result])
  const hist = useMemo(
    () =>
      m ? result.history.map((h) => ({ label: fmtDay(`${h.month}-01`, 'MMM yy'), v: h.values[m.key] ?? null, partial: h.partial })) : [],
    [m, result.history],
  )
  const hasDaily = dailyRows.some((d) => d.cur != null || d.prev != null)
  const hasHist = hist.some((h) => h.v != null)
  const views = [
    { value: 'bars', label: 'Then vs now' },
    ...(hasDaily ? [{ value: 'days', label: 'Day by day' }] : []),
    ...(hasHist ? [{ value: 'months', label: 'Six months' }] : []),
  ]
  const active = views.some((v) => v.value === view) ? view : 'bars'
  const fmt = (v) => formatValue(m.kind, v, money)

  const options = groupedMetrics
    .map((g) => ({ g, list: g.metrics.filter((x) => x.verdict !== 'unavailable') }))
    .filter((x) => x.list.length)
  return (
    <Card data-testid="then-now-explore">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <CardTitle as="h3">Look closer</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">Pick a figure to see both periods, each day, and the last six months.</p>
        </div>
        {options.length > 0 && (
          <div className="w-full sm:w-64">
            <Select aria-label="Metric to chart" value={m?.key ?? ''} onChange={(e) => onSelect(e.target.value)}>
              {options.map(({ g, list }) => (
                <optgroup key={g.key} label={g.label}>
                  {list.map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {!m || m.verdict === 'unavailable' ? (
          <Chart height={180} empty emptyText="Nothing can be compared yet, so there is nothing to chart." />
        ) : (
          <div className="space-y-3">
            {views.length > 1 && <Segmented aria-label="Chart view" value={active} onChange={setView} options={views} />}
            {active === 'bars' && (
              <Chart height={240} summary={`${m.label}: ${names[1]} ${fmt(m.prev)}, ${names[0]} ${fmt(m.cur)}.`}>
                <BarChart data={[{ name: m.label, prev: m.prev, cur: m.cur }]} barGap={8}>
                  {grid()}
                  {xAxis({ dataKey: 'name' })}
                  {yAxis({ width: 52, tickFormatter: tick(m.kind) })}
                  {tooltip({ formatter: (v, n) => [fmt(v), n] })}
                  <Bar dataKey="prev" name={names[1]} fill="var(--c-axis)" fillOpacity={0.55} radius={[6, 6, 2, 2]} maxBarSize={72} />
                  <Bar dataKey="cur" name={names[0]} fill={C.mod} radius={[6, 6, 2, 2]} maxBarSize={72} />
                </BarChart>
              </Chart>
            )}
            {active === 'days' && (
              <Chart height={260} summary={`${m.label} day by day, ${names[0]} against ${names[1]}: ${dailyRows.length} days lined up.`}>
                <LineChart data={dailyRows}>
                  {grid()}
                  {xAxis({ dataKey: 'label' })}
                  {yAxis({ width: 52, tickFormatter: tick(m.kind) })}
                  {tooltip({
                    formatter: (v, n) => [fmt(v), n],
                    labelFormatter: (l, items) => {
                      const p = items?.[0]?.payload
                      return p
                        ? `${l} · ${names[0]} ${fmtDay(p.curDate, 'd MMM')}${p.prevDate ? ` · ${names[1]} ${fmtDay(p.prevDate, 'd MMM')}` : ''}`
                        : l
                    },
                  })}
                  <Line
                    type="monotone"
                    dataKey="prev"
                    name={names[1]}
                    stroke="var(--c-axis)"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cur"
                    name={names[0]}
                    stroke={C.mod}
                    strokeWidth={2.25}
                    dot={dailyRows.length <= 14}
                    connectNulls={false}
                  />
                </LineChart>
              </Chart>
            )}
            {active === 'months' && (
              <Chart height={260} summary={seriesSummary(`${m.label}, last 6 months`, hist, 'v')}>
                <LineChart data={hist}>
                  {grid()}
                  {xAxis({ dataKey: 'label' })}
                  {yAxis({ width: 52, tickFormatter: tick(m.kind) })}
                  {tooltip({ formatter: (v) => [fmt(v), m.label] })}
                  <Line
                    type="monotone"
                    dataKey="v"
                    name={m.label}
                    stroke={C.mod}
                    strokeWidth={2.25}
                    dot
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                  />
                </LineChart>
              </Chart>
            )}
            <p className="text-xs text-muted-foreground">
              {active === 'months'
                ? 'Gaps mean nothing had been recorded in that month. The latest month may still be running.'
                : active === 'days'
                  ? 'Dashed line: the earlier period. Day 1 of each period is lined up with day 1 of the other. A gap is a day with no record.'
                  : `Grey: ${names[1].toLowerCase()}. Colour: ${names[0].toLowerCase()}.`}
            </p>
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer select-none rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-primary">
                Show the figures as text
              </summary>
              <p className="mt-1">
                {m.label}: {names[1]} {fmt(m.prev)}, {names[0]} {fmt(m.cur)}.
              </p>
            </details>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
