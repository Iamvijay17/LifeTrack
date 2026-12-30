import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { fmtDay } from '@lifetrack/utils'
import { goalsDashboard } from '@lifetrack/core/moduleDashboards'
import { useTheme } from '../../providers/ThemeProvider'
import { BarChart } from '../../ui/charts'
import { Badge, ProgressBar } from '../../ui/controls'
import { Card, Txt } from '../../ui'
import { BarList, RangePicker, inWords } from './parts'
import type { RowOf } from '../../data/rows'
import type { Settings } from '../../hooks/useSettings'

const PACE_TONE = { overdue: 'danger', behind: 'warning', on_track: 'success', undated: 'neutral' } as const

/** Which goals need attention, and what has been finished lately. */
export function GoalsDashboard({ goals, milestones, sessions, today, settings }: { goals: RowOf<'goals'>[]; milestones: RowOf<'milestones'>[]; sessions: RowOf<'study_sessions'>[]; today: string; settings: Settings }) {
  const { colors } = useTheme()
  const [days, setDays] = useState(30)
  const d = useMemo(() => goalsDashboard(goals, milestones, sessions, { today, tz: settings.timezone, weekStartsOn: settings.week_starts_on, days }), [goals, milestones, sessions, today, settings.timezone, settings.week_starts_on, days])
  const finished = d.trend.map((b) => ({ label: b.label, value: b.milestones + b.goals }))
  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Txt variant="heading">Pace</Txt>
        {d.dated ? <Txt variant="small" muted>{`${d.onTrack} on track · ${d.behind} behind · ${d.overdue} overdue`}</Txt> : null}
        {d.active.length === 0 ? <Txt muted>Active goals appear here, compared with an even pace to their target date.</Txt> : d.active.slice(0, 8).map(({ goal, percent, pace }) => (
          <View key={goal.id} style={{ gap: 6, paddingVertical: 8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}><Txt>{goal.title}</Txt></View>
              <Badge tone={PACE_TONE[pace.status as keyof typeof PACE_TONE]}>{pace.label}</Badge>
            </View>
            <ProgressBar value={percent} color={pace.status === 'overdue' ? colors.danger : undefined} label={`${goal.title} progress`} />
            <Txt variant="small" muted>{`${percent}% done${pace.status === 'on_track' || pace.status === 'behind' ? ` · ${pace.expected}% expected by now` : ''}${goal.due_date ? ` · due ${fmtDay(goal.due_date, 'd MMM')}` : ''}`}</Txt>
          </View>
        ))}
        {d.active.length > 8 ? <Txt variant="small" muted>{`${d.active.length - 8} more in Active.`}</Txt> : null}
      </Card>
      <Card>
        <Txt variant="heading">Next milestones</Txt>
        {d.nextMilestones.length === 0 ? <Txt muted>Give a milestone a due date to see it here.</Txt> : d.nextMilestones.map((m) => (
          <View key={m.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
            <View style={{ flex: 1 }}><Txt>{m.title}</Txt><Txt variant="small" muted>{m.goal}</Txt></View>
            <Badge tone={m.overdue ? 'danger' : 'neutral'}>{`${m.overdue ? 'Overdue · ' : ''}${fmtDay(m.due_date, 'd MMM')}`}</Badge>
          </View>
        ))}
      </Card>
      <RangePicker days={days} onDays={setDays} />
      <Card>
        <Txt variant="heading">{`Finished ${days > 31 ? 'per week' : 'per day'}`}</Txt>
        <Txt variant="small" muted>{`Milestones ${d.milestonesDone} · Goals ${d.goalsCompleted}`}</Txt>
        <BarChart data={finished} summary={inWords('Milestones and goals finished', finished, 'value')} />
      </Card>
      <Card>
        <Txt variant="heading">Progress by category</Txt>
        {d.byCategory.length === 0 ? <Txt muted>No active goals.</Txt>
          : <BarList max={100} rows={d.byCategory.map((c) => ({ name: c.name, text: `${c.count} goal${c.count === 1 ? '' : 's'} · ${c.percent}%`, parts: [{ value: c.percent }] }))} />}
      </Card>
    </View>
  )
}
