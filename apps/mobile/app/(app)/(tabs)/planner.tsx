import { useCallback, useMemo, useState } from 'react'
import { Pressable, SectionList, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { asLabel, fmtDay } from '@lifetrack/utils'
import { recurrenceLabel } from '@lifetrack/core/recurrence'
import { groupTasksForDay, taskFlags } from '@lifetrack/core/tasks'
import { api } from '../../../src/data/client'
import { haptics } from '../../../src/lib/haptics'
import { useToTop } from '../../../src/lib/toTop'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useSettings } from '../../../src/hooks/useSettings'
import { useAction } from '../../../src/hooks/useAction'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { PlannerDashboard } from '../../../src/features/dashboards/PlannerDashboard'
import { TaskForm } from '../../../src/features/planner/TaskForm'
import { useCompleteTask, useMoveToToday } from '../../../src/features/planner/taskActions'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, DateNav, EmptyState, Segmented, pullToRefresh } from '../../../src/ui/controls'
import { details } from '../../../src/ui/details'
import { CheckCircle, StrikeText } from '../../../src/ui/motion'
import { Button, Txt } from '../../../src/ui'
import { BannerSlot } from '../../../src/features/smart/BannerSlot'
import type { RowOf } from '../../../src/data/rows'

const PRIORITY_TONE = { urgent: 'danger', high: 'danger', medium: 'warning', low: 'neutral' } as const

function TaskRow({ task, today, showDue, onMenu }: { task: RowOf<'tasks'>; today: string; showDue?: boolean; onMenu: (t: RowOf<'tasks'>) => void }) {
  const { colors } = useTheme()
  const { done, inactive, overdue } = taskFlags(task, today)
  const [complete, completing] = useCompleteTask(today)
  const [reopen, reopening] = useAction(() => api.setTaskStatus(task, 'pending', today))
  const pending = completing || reopening
  const due = (showDue || overdue) && task.due_date ? `${overdue ? 'Overdue · ' : ''}${fmtDay(task.due_date, 'd MMM')}` : null
  const status = task.status === 'in_progress' ? 'In progress' : inactive ? asLabel(task.status) : null
  const repeats = task.recurrence !== 'none' ? recurrenceLabel(task.recurrence) : null
  const mark = done ? '✓' : inactive ? '✕' : task.status === 'in_progress' ? '◐' : ''
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, opacity: pending ? 0.6 : 1 }}>
      {inactive || task.status === 'in_progress' ? (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: false, busy: pending }} accessibilityLabel={`Complete ${task.title}`} disabled={pending} onPress={() => { haptics.success(); complete(task) }} hitSlop={8}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.mutedForeground, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: colors.mutedForeground, fontSize: 14, fontWeight: '700' }}>{mark}</Text>
          </View>
        </Pressable>
      ) : (
        <CheckCircle done={done} onPress={() => (done ? reopen() : complete(task))} label={done ? `Mark ${task.title} as not done` : `Complete ${task.title}`} />
      )}
      <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${task.title}`} accessibilityValue={details(due, status, task.category, task.priority !== 'medium' && `${asLabel(task.priority)} priority`, repeats && `repeats ${repeats.toLowerCase()}`)} onPress={() => onMenu(task)} style={{ flex: 1, gap: 4 }}>
        <StrikeText done={done || inactive} numberOfLines={2} style={{ color: done || inactive ? colors.mutedForeground : colors.foreground, fontSize: 16 }}>{task.title}</StrikeText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Badge tone="primary">{task.category}</Badge>
          {task.priority !== 'medium' ? <Badge tone={PRIORITY_TONE[task.priority]}>{asLabel(task.priority)}</Badge> : null}
          {status ? <Badge tone={inactive ? 'neutral' : 'warning'}>{status}</Badge> : null}
          {repeats ? <Badge>↻ {repeats}</Badge> : null}
          {due ? <Badge tone={overdue ? 'danger' : 'neutral'}>{due}</Badge> : null}
        </View>
      </Pressable>
    </View>
  )
}

export default function Planner() {
  const page = useToTop<SectionList<RowOf<'tasks'>, { title: string; data: RowOf<'tasks'>[]; showDue?: boolean }>>('planner')
  const { colors } = useTheme()
  const today = useToday()
  const [date, setDate] = useState<string | null>(null)
  const day = date ?? today
  const goTo = (d: string | null | undefined) => setDate(d && d !== today ? d : null) // today moves on at midnight
  const { settings } = useSettings()
  const [view, setView] = useState<'day' | 'dashboard'>('day')
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('tasks')
  const [form, setForm] = useState<{ open: boolean; task: RowOf<'tasks'> | null }>({ open: false, task: null })
  const [menuTask, setMenuTask] = useState<RowOf<'tasks'> | null>(null)
  const [setStatus] = useAction((t: RowOf<'tasks'>, s: RowOf<'tasks'>['status']) => api.setTaskStatus(t, s, today))
  const [moveToToday] = useMoveToToday(today)
  const [del] = useRemove('tasks')
  useOpenRecord({ loading, unconfirmed, error, refetch }, { task: { rows: data.tasks, open: (r) => { setView('day'); goTo(r.due_date); setMenuTask(r) } } })
  const router = useRouter()
  const asked = useLocalSearchParams<{ day?: string }>()?.day // the overdue row on Home asks for today
  useFocusEffect(useCallback(() => {
    if (asked === 'today') { setView('day'); setDate(null); router.setParams({ day: undefined } as never) }
  }, [asked])) // eslint-disable-line react-hooks/exhaustive-deps -- only when it is asked, not when the router changes

  const sections = useMemo(() => {
    const g = groupTasksForDay(data.tasks, day, today)
    return {
      g,
      list: [
        { title: 'Overdue', data: g.overdue, showDue: true },
        { title: 'Top priorities', data: g.priorities },
        { title: 'Pending', data: g.pending },
        { title: 'Completed', data: g.done },
        { title: 'Skipped / cancelled', data: g.off },
        { title: 'No due date', data: g.someday, showDue: false },
      ].filter((s) => s.data.length > 0),
    }
  }, [data.tasks, day, today])

  const ready = !loading && !error
  const t = menuTask
  const open = t && !taskFlags(t, today).done && !taskFlags(t, today).inactive
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      {/* One list for everything, heading included: fixed above it, the heading and a banner left a small screen only a third of its height for the tasks. */}
      <SectionList
        ref={page}
        sections={ready && view === 'day' ? sections.list : []}
        keyExtractor={(t) => t.id}
        refreshControl={pullToRefresh(refreshing, refetch)}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, flexGrow: 1 }}
        ListHeaderComponent={(
          <View style={{ paddingVertical: 16, gap: 12 }}>
            <BannerSlot />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Txt variant="title">Planner</Txt>
              <Button title="＋ New" onPress={() => setForm({ open: true, task: null })} />
            </View>
            <Segmented value={view} onChange={setView} options={[{ value: 'day', label: 'Day plan' }, { value: 'dashboard', label: 'Dashboard' }]} />
            {view === 'day' ? <DateNav date={day} today={today} onChange={goTo} pickTitle="Go to a date" /> : null}
          </View>
        )}
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', marginTop: 16, letterSpacing: 0.5 }}>{section.title} · {section.data.length}</Text>
        )}
        renderItem={({ item, section }) => <TaskRow task={item} today={today} showDue={section.showDue} onMenu={setMenuTask} />}
        ListEmptyComponent={(
          <DataGate loading={loading} error={error} onRetry={refetch}>
            {view === 'dashboard'
              ? <PlannerDashboard tasks={data.tasks} today={today} settings={settings} onOpenDay={(d) => { goTo(d); setView('day') }} />
              : <EmptyState title="Nothing planned for this day" description="Add tasks to build a plan. Daily progress is calculated from what you plan and finish." action={{ label: 'Add a task', onPress: () => setForm({ open: true, task: null }) }} />}
          </DataGate>
        )}
      />
      <ActionSheet visible={!!t} title={t?.title ?? ''} onClose={() => setMenuTask(null)} actions={t ? [
        { label: 'Move to today', hidden: !open || t.due_date === today, onPress: () => moveToToday(t) },
        { label: 'Start', hidden: !open || t.status === 'in_progress', onPress: () => setStatus(t, 'in_progress') },
        { label: 'Skip', hidden: !open, onPress: () => setStatus(t, 'skipped') },
        { label: 'Cancel task', hidden: !open, onPress: () => setStatus(t, 'cancelled') },
        { label: 'Reopen', hidden: !!open, onPress: () => setStatus(t, 'pending') },
        { label: 'Edit', onPress: () => setForm({ open: true, task: t }) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this task?', t.recurrence !== 'none' ? 'Only this occurrence is deleted.' : t.title)) del(t.id) } },
      ] : []} />
      <TaskForm visible={form.open} task={form.task} defaultDate={day} onClose={() => setForm({ open: false, task: null })} />
    </SafeAreaView>
  )
}
