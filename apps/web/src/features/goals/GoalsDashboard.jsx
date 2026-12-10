import { useMemo, useState } from 'react'
import { Bar, BarChart, Legend } from 'recharts'
import { goalsDashboard } from '@lifetrack/core/moduleDashboards'
import { BarList, EmptyLine, Panel, RangeRow } from '@/components/shared/ModuleDashboard'
import { C, Chart, grid, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { Badge, Progress } from '@/components/ui/misc'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/utils'

const PACE_TONE = { overdue: 'danger', behind: 'warning', on_track: 'success', undated: 'neutral' }

/** Which goals need attention, and what has been finished lately. */
export default function GoalsDashboard({ goals, milestones, sessions, today, settings }) {
  const [days, setDays] = useState(30)
  const { timezone: tz, week_starts_on: weekStartsOn } = settings
  const d = useMemo(
    () => goalsDashboard(goals, milestones, sessions, { today, tz, weekStartsOn, days }),
    [goals, milestones, sessions, today, tz, weekStartsOn, days],
  )
  return (
    <div className="space-y-4">
      <RangeRow days={days} onDays={setDays}>
        {plural(d.milestonesDone, 'milestone')} and {plural(d.goalsCompleted, 'goal')} finished in the last {days} days
      </RangeRow>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel
          title="Pace"
          hint={d.dated ? `${d.onTrack} on track · ${d.behind} behind · ${d.overdue} overdue` : undefined}
          className="lg:col-span-2"
        >
          {d.active.length === 0 ? (
            <EmptyLine>Active goals appear here, compared with an even pace to their target date.</EmptyLine>
          ) : (
            <ul aria-label="Pace of active goals" className="space-y-4">
              {d.active.slice(0, 8).map(({ goal, percent, pace }) => (
                <li key={goal.id}>
                  <div className="mb-1.5 flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-medium">{goal.title}</span>
                    <Badge tone={PACE_TONE[pace.status]}>{pace.label}</Badge>
                  </div>
                  <Progress value={percent} tone={pace.status === 'overdue' ? 'danger' : 'primary'} label={`${goal.title} progress`} />
                  <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {percent}% done
                    {pace.status === 'on_track' || pace.status === 'behind' ? ` · ${pace.expected}% expected by now` : ''}
                    {goal.due_date ? ` · due ${fmtDay(goal.due_date, 'd MMM')}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {d.active.length > 8 && <p className="mt-3 text-xs text-muted-foreground">{d.active.length - 8} more in Active.</p>}
        </Panel>
        <Panel title="Next milestones">
          {d.nextMilestones.length === 0 ? (
            <EmptyLine>Give a milestone a due date to see it here.</EmptyLine>
          ) : (
            <ul aria-label="Next milestones" className="space-y-3">
              {d.nextMilestones.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{m.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{m.goal}</span>
                  </span>
                  <Badge tone={m.overdue ? 'danger' : 'neutral'} className="shrink-0">
                    {m.overdue ? 'Overdue · ' : ''}
                    {fmtDay(m.due_date, 'd MMM')}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Finished" hint={days > 31 ? 'per week' : 'per day'} className="lg:col-span-2">
          <Chart
            height={210}
            empty={d.milestonesDone + d.goalsCompleted === 0}
            emptyText="Tick off a milestone to start the chart."
            summary={`${seriesSummary('Milestones finished', d.trend, 'milestones')} ${seriesSummary('Goals finished', d.trend, 'goals')}`}
          >
            <BarChart data={d.trend}>
              {grid()}
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis({ allowDecimals: false })}
              {tooltip()}
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="milestones" name="Milestones" stackId="a" fill={C.mod} maxBarSize={36} />
              <Bar dataKey="goals" name="Goals" stackId="a" fill={C.success} radius={[6, 6, 0, 0]} maxBarSize={36} />
            </BarChart>
          </Chart>
        </Panel>
        <Panel title="Progress by category">
          {d.byCategory.length === 0 ? (
            <EmptyLine>No active goals.</EmptyLine>
          ) : (
            <BarList
              label="Average progress by category"
              max={100}
              rows={d.byCategory.map((c) => ({
                name: c.name,
                text: `${plural(c.count, 'goal')} · ${c.percent}%`,
                parts: [{ value: c.percent, className: 'bg-mod' }],
              }))}
            />
          )}
        </Panel>
      </div>
    </div>
  )
}
