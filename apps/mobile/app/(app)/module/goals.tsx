import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { asLabel, fmtDay, uid } from '@lifetrack/utils'
import { daysLeft, daysLeftLabel, goalList, goalSourceLabel, goalsSummary, isOverdue, orderedMilestones, PERIODS, periodLabel } from '@lifetrack/core/goals'
import { milestoneFormSchema } from '@lifetrack/schemas'
import { api } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useSettings } from '../../../src/hooks/useSettings'
import { useAction } from '../../../src/hooks/useAction'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { GoalsDashboard } from '../../../src/features/dashboards/GoalsDashboard'
import { GoalForm } from '../../../src/features/goals/GoalForm'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { details } from '../../../src/ui/details'
import { CheckCircle, StrikeText, useConfetti } from '../../../src/ui/motion'
import { Badge, Chip, DataGate, DateField, EmptyState, ProgressBar, Segmented, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { Button, Card, Field, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'

/** The milestone being typed. It has its id already, so that saving it again after a lost answer does not add a second one (see api.addRow). */
const nextMilestone = () => ({ id: uid(), title: '', due: '' })

function Milestones({ goal, milestones }: { goal: RowOf<'goals'>; milestones: RowOf<'milestones'>[] }) {
  const { colors } = useTheme()
  const [draft, setDraft] = useState(nextMilestone)
  const { title, due } = draft
  const [error, setError] = useState('')
  const mine = orderedMilestones(goal.id, milestones)
  const [add, adding] = useAction(async () => {
    const r = milestoneFormSchema.safeParse({ title, due_date: due })
    if (!r.success) { setError(r.error.issues[0].message); return }
    setError('')
    await api.addRow('milestones', draft.id, { goal_id: goal.id, title: r.data.title, due_date: r.data.due_date || null, position: mine.length })
    setDraft((d) => (d === draft ? nextMilestone() : { ...d, id: uid() })) // the next one may be typed by now
  })
  const [toggle] = useAction((m: RowOf<'milestones'>) => api.toggleMilestone(m))
  const [remove] = useRemove('milestones')
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 8 }}>
      {mine.map((m) => (
        <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <CheckCircle done={m.done} onPress={() => toggle(m)} label={`${m.done ? 'Mark not done' : 'Mark done'}: ${m.title}`} color={colors.success} size={22} />
          <StrikeText done={m.done} numberOfLines={3} containerStyle={{ flex: 1 }} style={{ color: m.done ? colors.mutedForeground : colors.foreground }}>{m.title}</StrikeText>
          {m.due_date ? <Txt variant="small" muted>{fmtDay(m.due_date, 'd MMM')}</Txt> : null}
          <Pressable accessibilityRole="button" accessibilityLabel={`Delete milestone ${m.title}`} onPress={async () => { if (await confirm('Delete this milestone?', m.title)) remove(m.id) }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: colors.mutedForeground, fontSize: 18 }}>✕</Text>
          </Pressable>
        </View>
      ))}
      <Field label="New milestone" value={title} onChangeText={(t) => setDraft((d) => ({ ...d, title: t }))} error={error} placeholder="Add a milestone" maxLength={160} returnKeyType="done" onSubmitEditing={add} />
      <DateField label="Milestone due date" value={due} onChange={(day) => setDraft((d) => ({ ...d, due: day }))} clearable />
      <Button title="Add milestone" variant="ghost" onPress={add} loading={adding} />
    </View>
  )
}

export default function Goals() {
  const { colors } = useTheme()
  const today = useToday()
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('goals', 'milestones', 'study_sessions')
  const [tab, setTab] = useState<'active' | 'history' | 'dashboard'>('active')
  const { settings } = useSettings()
  const [period, setPeriod] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [form, setForm] = useState<{ open: boolean; goal: RowOf<'goals'> | null }>({ open: false, goal: null })
  const [menu, setMenu] = useState<RowOf<'goals'> | null>(null)
  const [setStatus] = useAction((g: RowOf<'goals'>, s: RowOf<'goals'>['status']) => api.setGoalStatus(g, s))
  const [del] = useRemove('goals')
  useOpenRecord({ loading, unconfirmed, error, refetch }, { goal: { rows: data.goals, open: (r) => { setTab(r.status === 'active' ? 'active' : 'history'); setPeriod(''); setMenu(r) } } })

  const shown = useMemo(() => goalList(data.goals, data.milestones, data.study_sessions, { tab, period }), [data, tab, period])
  const sum = useMemo(() => goalsSummary(data.goals, data.milestones, data.study_sessions, today), [data, today])
  // Completing a goal is worth celebrating, as it happens.
  const confetti = useConfetti()
  const wasCompleted = useRef<number | null>(null)
  useEffect(() => {
    if (loading || unconfirmed) return
    if (wasCompleted.current != null && sum.completed > wasCompleted.current) confetti.fire('🎯 Goal complete')
    wasCompleted.current = sum.completed
  }, [sum.completed, loading, unconfirmed]) // eslint-disable-line react-hooks/exhaustive-deps -- as it happens: only a change of the count
  const g = menu
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Goals & Milestones" action={<Button title="＋ New" onPress={() => setForm({ open: true, goal: null })} />} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <StatTile label="Active" value={sum.active} sub={`${sum.overdue} overdue`} />
            <StatTile label="Completed" value={sum.completed} sub={sum.completedShare != null ? `${sum.completedShare}% of closed goals` : undefined} />
            <StatTile label="Average progress" value={sum.avgProgress == null ? '—' : `${sum.avgProgress}%`} progress={sum.avgProgress} />
            <StatTile label="Milestones done" value={sum.milestonesTotal ? `${sum.milestonesDone}/${sum.milestonesTotal}` : '—'} sub={sum.milestonesTotal ? undefined : 'none set'} />
          </View>
          <Segmented value={tab} onChange={setTab} options={[{ value: 'active', label: 'Active' }, { value: 'history', label: 'History' }, { value: 'dashboard', label: 'Dashboard' }]} />
          {tab === 'dashboard' ? <GoalsDashboard goals={data.goals} milestones={data.milestones} sessions={data.study_sessions} today={today} settings={settings} /> : (<>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <Chip label="All types" selected={period === ''} onPress={() => setPeriod('')} />
            {PERIODS.map((p) => <Chip key={p.value} label={p.label} selected={period === p.value} onPress={() => setPeriod(p.value)} />)}
          </ScrollView>
          {shown.length === 0
            ? <EmptyState title={tab === 'active' ? 'No active goals' : 'No completed or archived goals yet'} description={tab === 'active' ? 'Set a goal, break it into milestones and watch the progress bar fill.' : 'Finished goals are kept here as your history.'} action={tab === 'active' ? { label: 'Create a goal', onPress: () => setForm({ open: true, goal: null }) } : undefined} />
            : shown.map(({ g: goal, p }) => {
              const over = isOverdue(goal, today), left = daysLeft(goal, today)
              const ms = data.milestones.filter((m) => m.goal_id === goal.id)
              return (
                <Card key={goal.id}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Options for ${goal.title}`} accessibilityValue={details(`${p.percent}%`, over && 'overdue', goal.due_date ? `target ${fmtDay(goal.due_date, 'd MMM yyyy')}` : 'no target date', goal.status === 'active' && left != null && !over && daysLeftLabel(left))} onPress={() => setMenu(goal)} style={{ gap: 6 }}>
                    <Text style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{goal.title}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      <Badge tone="primary">{periodLabel(goal.period)}</Badge><Badge>{goal.category}</Badge>
                      {goal.status !== 'active' ? <Badge tone={goal.status === 'completed' ? 'success' : 'neutral'}>{asLabel(goal.status)}</Badge> : null}
                      {over ? <Badge tone="danger">Overdue</Badge> : null}
                    </View>
                    {goal.notes ? <Txt variant="small" muted>{goal.notes}</Txt> : null}
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Txt variant="small" muted>{p.source === 'completed' ? '' : goalSourceLabel(p)}</Txt><Txt variant="small">{p.percent}%</Txt></View>
                    <ProgressBar value={p.percent} color={p.percent >= 100 ? colors.success : over ? colors.danger : colors.primary} label={`${goal.title} progress`} />
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Txt variant="small" muted>{goal.start_date ? `${fmtDay(goal.start_date, 'd MMM')} → ` : ''}{goal.due_date ? fmtDay(goal.due_date, 'd MMM yyyy') : 'No target date'}</Txt>
                      {goal.status === 'active' && left != null ? <Txt variant="small" muted>{daysLeftLabel(left)}</Txt> : null}
                    </View>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: !!open[goal.id] }} onPress={() => setOpen((o) => ({ ...o, [goal.id]: !o[goal.id] }))} style={{ minHeight: 44, justifyContent: 'center' }}>
                    <Text style={{ color: colors.secondary, fontWeight: '600' }}>{ms.length ? `Milestones (${ms.filter((m) => m.done).length}/${ms.length})` : 'Milestones'} {open[goal.id] ? '▴' : '▾'}</Text>
                  </Pressable>
                  {open[goal.id] ? <Milestones goal={goal} milestones={data.milestones} /> : null}
                </Card>
              )
            })}
          </>)}
        </DataGate>
      </ScrollView>
      <ActionSheet visible={!!g} title={g?.title ?? ''} onClose={() => setMenu(null)} actions={g ? [
        { label: 'Edit', onPress: () => setForm({ open: true, goal: g }) },
        { label: 'Mark completed', hidden: g.status === 'completed', onPress: () => setStatus(g, 'completed') },
        { label: 'Reopen', hidden: g.status === 'active', onPress: () => setStatus(g, 'active') },
        { label: 'Archive', hidden: g.status === 'archived', onPress: () => setStatus(g, 'archived') },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this goal?', 'Its milestones are deleted too. Notes and study sessions stay.')) del(g.id) } },
      ] : []} />
      <GoalForm visible={form.open} goal={form.goal} today={today} onClose={() => setForm({ open: false, goal: null })} />
      {confetti.node}
    </SafeAreaView>
  )
}
