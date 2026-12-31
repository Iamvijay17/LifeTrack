import { useMemo, useState } from 'react'
import { Clock } from 'lucide-react'
import { EmptyState } from '@/components/shared/states'
import { Segmented } from '@/components/ui/misc'
import { Delta, Panel } from '@/features/insights/parts'
import { comparisonRanges, compareValue, periodFor } from '@lifetrack/core/insights'
import { compareRanges, rangeSummary } from '@lifetrack/core/timeAudit'
import { addDays, fmtDay } from '@/lib/dates'
import { mins } from './format'

const PRESETS = [
  { value: 'day', label: 'Today vs yesterday', cur: 'Today', prev: 'Yesterday' },
  { value: 'week', label: 'This week vs last week', cur: 'This week', prev: 'Last week' },
  { value: 'month', label: 'This month vs last month', cur: 'This month', prev: 'Last month' },
]

/** A period against the one before it. Figures are per logged day, and a side with nothing logged is "n/a", never zero. */
export function CompareView({ entries, categories, today, tz, weekStartsOn, nowMs }) {
  const [kind, setKind] = useState('week')
  const preset = PRESETS.find((p) => p.value === kind)
  const model = useMemo(() => {
    const r = comparisonRanges(periodFor(kind, today, weekStartsOn), kind, today)
    const side = (x) =>
      rangeSummary(entries, { from: x.from, to: x.upto < x.from ? addDays(x.from, -1) : x.upto }, tz, categories, { nowMs, today })
    const cur = side(r.current)
    const prev =
      r.previous.days > 0
        ? side(r.previous)
        : rangeSummary([], { from: r.previous.from, to: addDays(r.previous.from, -1) }, tz, categories, { nowMs, today })
    return { r, cur, prev, cmp: compareRanges(cur, prev, compareValue) }
  }, [entries, categories, kind, today, tz, weekStartsOn, nowMs])
  const { r, cur, prev, cmp } = model
  const span = (x) => (x.from === x.to ? fmtDay(x.from, 'EEE d MMM') : `${fmtDay(x.from, 'd MMM')} – ${fmtDay(x.upto ?? x.to, 'd MMM')}`)
  const m = (row) => ({ ...row, kind: 'minutes' })
  const pts = (row) => ({
    ...row,
    kind: 'rate',
    cur: row.cur == null ? null : row.cur / 100,
    prev: row.prev == null ? null : row.prev / 100,
    diff: row.diff == null ? null : row.diff / 100,
  })

  return (
    <div className="space-y-4">
      <Segmented
        aria-label="What to compare"
        value={kind}
        onChange={setKind}
        options={PRESETS.map(({ value, label }) => ({ value, label }))}
      />
      <p className="text-xs text-muted-foreground" data-testid="time-compare-note">
        {preset.cur}: {span(r.current)} · {preset.prev}: {span(r.previous)}. Figures are per day you logged, so a half-logged period is not
        shown as a drop.
        {r.partial && ' The current period is still running, so it is compared with the same number of days of the one before.'}
      </p>
      {!cmp.comparable ? (
        <EmptyState
          icon={Clock}
          title="Nothing to compare yet"
          description={`A comparison needs entries on both sides. ${!cur.hasData ? `${preset.cur} has no entries yet` : `${preset.prev} has no entries`}, so no change is shown rather than a made-up zero.`}
        />
      ) : null}
      <Panel title="Headline figures" hint="Average per logged day.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Figure</th>
                <th className="py-2 text-right font-medium">{preset.cur}</th>
                <th className="py-2 text-right font-medium">{preset.prev}</th>
                <th className="py-2 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {cmp.metrics.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="py-2.5 text-left font-normal">
                    {row.label}
                  </th>
                  <td className="whitespace-nowrap py-2.5 text-right tabular-nums">{mins(row.cur)}</td>
                  <td className="whitespace-nowrap py-2.5 pl-3 text-right tabular-nums text-muted-foreground">{mins(row.prev)}</td>
                  <td className="py-2.5 pl-3 text-right">
                    <Delta row={m(row)} />
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-2.5 text-left font-normal">
                  Productive share of awake time
                </th>
                <td className="py-2.5 text-right tabular-nums">{cmp.productivity.cur == null ? '—' : `${cmp.productivity.cur}%`}</td>
                <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                  {cmp.productivity.prev == null ? '—' : `${cmp.productivity.prev}%`}
                </td>
                <td className="py-2.5 pl-3 text-right">
                  <Delta row={pts(cmp.productivity)} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Logged days: {cur.trackedDays} of {cur.days} now, {prev.trackedDays} of {prev.days} before. Time nobody logged is not part of any
          figure.
        </p>
      </Panel>
      {cmp.categories.length > 0 && (
        <Panel title="By category" hint="Average per logged day.">
          <ul className="divide-y divide-border">
            {cmp.categories.map((c) => (
              <li key={c.key} className="flex items-center gap-3 py-2.5 text-sm">
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                <span className="min-w-0 flex-1">{c.label}</span>
                <span className="shrink-0 text-right tabular-nums">
                  {mins(c.cur)}
                  <span className="block text-xs text-muted-foreground sm:hidden">was {mins(c.prev)}</span>
                </span>
                <span className="hidden w-20 shrink-0 text-right tabular-nums text-muted-foreground sm:block">{mins(c.prev)}</span>
                <span className="flex w-[5.5rem] shrink-0 justify-end">
                  <Delta row={m(c)} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
