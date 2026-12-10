import { useMemo, useState } from 'react'
import { Bar, BarChart } from 'recharts'
import { CheckCircle2, Clock, ListTodo, Percent } from 'lucide-react'
import { plannerDashboard } from '@lifetrack/core/moduleDashboards'
import { BarList, EmptyLine, Panel, RangeRow } from '@/components/shared/ModuleDashboard'
import { Chart, G, grid, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { StatCard } from '@/components/shared/StatCard'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/utils'

const pct = (v) => (v == null ? '—' : `${v}%`)

/** How the plan is going: what got finished, how reliably, and what the next week holds. `onOpenDay` opens a day in the day plan. */
export default function PlannerDashboard({ tasks, today, settings, onOpenDay }) {
  const [days, setDays] = useState(30)
  const { timezone: tz, week_starts_on: weekStartsOn } = settings
  const d = useMemo(() => plannerDashboard(tasks, { today, tz, weekStartsOn, days }), [tasks, today, tz, weekStartsOn, days])
  return (
    <div className="space-y-4">
      <RangeRow days={days} onDays={setDays}>
        {fmtDay(d.from, 'd MMM')} – {fmtDay(today, 'd MMM')}
      </RangeRow>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={CheckCircle2} label="Completed" value={d.completed} sub={`in the last ${days} days`} />
        <StatCard
          icon={Percent}
          label="Completion rate"
          value={pct(d.completionRate)}
          sub={d.settled ? `of ${plural(d.settled, 'task')} due${d.skipped ? ` · ${d.skipped} skipped` : ''}` : 'no tasks were due'}
          progress={d.completionRate}
        />
        <StatCard icon={Clock} label="Done on time" value={pct(d.onTimeRate)} sub="by the due date" progress={d.onTimeRate} />
        <StatCard icon={ListTodo} label="Open now" value={d.open} sub={`${d.overdue} overdue`} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Tasks completed" hint={days > 31 ? 'per week' : 'per day'} className="lg:col-span-2">
          <Chart
            height={300}
            empty={d.completed === 0}
            emptyText="Finish a task to start the chart."
            summary={seriesSummary('Tasks completed', d.trend, 'done')}
          >
            <BarChart data={d.trend}>
              {grid()}
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis({ allowDecimals: false })}
              {tooltip({ formatter: (v) => [v, 'Completed'] })}
              <Bar dataKey="done" fill={G.mod} radius={[6, 6, 2, 2]} maxBarSize={36} />
            </BarChart>
          </Chart>
        </Panel>
        <Panel title="Next 7 days">
          <BarList
            label="Open tasks in the next 7 days"
            rows={d.upcoming.map((u) => ({
              key: u.date,
              name: u.label,
              text: u.open ? plural(u.open, 'task') : 'Free',
              parts: [{ value: u.open, className: 'bg-mod' }],
              onClick: () => onOpenDay(u.date),
            }))}
          />
        </Panel>
        <Panel title="By category" hint="done and open" className="lg:col-span-2">
          {d.byCategory.length === 0 ? (
            <EmptyLine>Tasks you plan are grouped here by category.</EmptyLine>
          ) : (
            <BarList
              label="Tasks by category"
              rows={d.byCategory.map((c) => ({
                name: c.name,
                text: `${c.done} done · ${c.open} open`,
                parts: [
                  { value: c.done, className: 'bg-mod' },
                  { value: c.open, className: 'bg-mod/35' },
                ],
              }))}
            />
          )}
        </Panel>
        <Panel title="Open by priority">
          {d.open === 0 ? (
            <EmptyLine>Nothing open.</EmptyLine>
          ) : (
            <BarList
              label="Open tasks by priority"
              rows={d.byPriority.map((p) => ({ name: p.label, text: String(p.open), parts: [{ value: p.open, className: 'bg-mod' }] }))}
            />
          )}
        </Panel>
      </div>
    </div>
  )
}
