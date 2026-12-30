import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { fmtDay } from '@lifetrack/utils'
import { plannerDashboard } from '@lifetrack/core/moduleDashboards'
import { BarChart } from '../../ui/charts'
import { StatTile } from '../../ui/controls'
import { Card, Txt } from '../../ui'
import { BarList, RangePicker, inWords } from './parts'
import type { RowOf } from '../../data/rows'
import type { Settings } from '../../hooks/useSettings'

const pct = (v: number | null) => (v == null ? '—' : `${v}%`)
const tasksText = (n: number) => `${n} task${n === 1 ? '' : 's'}`

/** How the plan is going: what got finished, how reliably, and what the next week holds. `onOpenDay` opens a day in the day plan. */
export function PlannerDashboard({ tasks, today, settings, onOpenDay }: { tasks: RowOf<'tasks'>[]; today: string; settings: Settings; onOpenDay: (d: string) => void }) {
  const [days, setDays] = useState(30)
  const d = useMemo(() => plannerDashboard(tasks, { today, tz: settings.timezone, weekStartsOn: settings.week_starts_on, days }), [tasks, today, settings.timezone, settings.week_starts_on, days])
  return (
    <View style={{ gap: 14 }}>
      <RangePicker days={days} onDays={setDays} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <StatTile label="Completed" value={d.completed} sub={`since ${fmtDay(d.from, 'd MMM')}`} />
        <StatTile label="Completion rate" value={pct(d.completionRate)} sub={d.settled ? `of ${tasksText(d.settled)} due` : 'no tasks were due'} progress={d.completionRate} />
        <StatTile label="Done on time" value={pct(d.onTimeRate)} sub="by the due date" progress={d.onTimeRate} />
        <StatTile label="Open now" value={d.open} sub={`${d.overdue} overdue`} />
      </View>
      <Card>
        <Txt variant="heading">{`Tasks completed ${days > 31 ? 'per week' : 'per day'}`}</Txt>
        <BarChart data={d.trend.map((b) => ({ label: b.label, value: b.done }))} summary={inWords('Tasks completed', d.trend, 'done')} />
      </Card>
      <Card>
        <Txt variant="heading">Next 7 days</Txt>
        <BarList rows={d.upcoming.map((u) => ({ key: u.date, name: u.label, text: u.open ? tasksText(u.open) : 'Free', parts: [{ value: u.open }], onPress: () => onOpenDay(u.date) }))} />
      </Card>
      <Card>
        <Txt variant="heading">By category</Txt>
        {d.byCategory.length === 0 ? <Txt muted>Tasks you plan are grouped here by category.</Txt>
          : <BarList rows={d.byCategory.map((c) => ({ name: c.name, text: `${c.done} done · ${c.open} open`, parts: [{ value: c.done }, { value: c.open, soft: true }] }))} />}
      </Card>
      <Card>
        <Txt variant="heading">Open by priority</Txt>
        {d.open === 0 ? <Txt muted>Nothing open.</Txt> : <BarList rows={d.byPriority.map((p) => ({ name: p.label, text: String(p.open), parts: [{ value: p.open }] }))} />}
      </Card>
    </View>
  )
}
