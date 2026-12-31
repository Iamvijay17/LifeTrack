import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, Switch, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { SafeAreaView } from 'react-native-safe-area-context'
import { habitHeatmap, habitStats, habitSummary, isScheduledOn, pctText, scheduleLabel } from '@lifetrack/core/habits'
import { api, store } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useAction } from '../../../src/hooks/useAction'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { HabitForm } from '../../../src/features/habits/HabitForm'
import { Heatmap } from '../../../src/ui/Heatmap'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { details } from '../../../src/ui/details'
import { Badge, Chip, DataGate, DateNav, EmptyState, ProgressBar, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { AnimatedNumber, CheckCircle, Hero, ProgressRing, useConfetti } from '../../../src/ui/motion'
import { Button, Card, Txt } from '../../../src/ui'
import { BannerSlot } from '../../../src/features/smart/BannerSlot'
import type { RowOf } from '../../../src/data/rows'
import type { HabitStat } from '../../../src/lib/coreTypes'
import { useToTop } from '../../../src/lib/toTop'
import { useHabitRows } from '../../../src/features/habits/useHabitRows'

function HabitRow({ s, date, onMenu }: { s: HabitStat; date: string; onMenu: (s: HabitStat) => void }) {
  const { colors } = useTheme()
  const { habit } = s
  const log = s.logs.find((l) => l.log_date === date)
  const done = log?.status === 'done'
  const off = log && !done
  const [setStatus] = useAction((st: RowOf<'habit_logs'>['status'] | null) => api.setHabitStatus(habit.id, date, st))
  const last = useRef(0)
  const tap = () => { const n = Date.now(); if (n - last.current < 600) return; last.current = n; return setStatus(done ? null : 'done') } // ignore accidental double taps
  const state = off ? (log.status === 'rest' ? 'Rest day' : 'Skipped') : !isScheduledOn(habit, date) && !log ? 'Not scheduled' : null
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: habit.archived_at ? 0.6 : 1 }}>
        <CheckCircle done={done} color={habit.color} size={44} disabled={!!habit.archived_at} onPress={tap} label={`${done ? 'Undo' : 'Complete'} ${habit.name}`} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Options for ${habit.name}`} accessibilityValue={details(state, scheduleLabel(habit), `streak ${s.current}${s.unit}`, `${pctText(s.rate30)} in 30 days`, habit.archived_at && 'archived')} onPress={() => onMenu(s)} style={{ flex: 1, gap: 4 }}>
          <Text numberOfLines={1} style={{ color: off ? colors.mutedForeground : colors.foreground, fontSize: 16, fontWeight: '600' }}>{habit.name}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{scheduleLabel(habit)} ·</Text>
            <Ionicons name="flame" size={12} color={s.current > 0 ? colors.warning : colors.mutedForeground} />
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{s.current}{s.unit} · {pctText(s.rate30)} (30d)</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {state ? <Badge>{state}</Badge> : null}
            {habit.archived_at ? <Badge>Archived</Badge> : null}
          </View>
        </Pressable>
      </View>
    </Card>
  )
}

const STREAK_MILESTONES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365, 500, 1000]

export default function Habits() {
  const page = useToTop('habits')
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const w = settings.week_starts_on
  const [date, setDate] = useState<string | null>(null)
  const day = date ?? today
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('habits', 'habit_logs')
  const habits = useHabitRows(data.habits)
  const [form, setForm] = useState<{ open: boolean; habit: RowOf<'habits'> | null }>({ open: false, habit: null })
  const [menu, setMenu] = useState<HabitStat | null>(null)
  const [focus, setFocus] = useState('all')
  const [showArchived, setShowArchived] = useState(false)
  const [setStatus] = useAction((id: string, st: RowOf<'habit_logs'>['status'] | null) => api.setHabitStatus(id, day, st))
  const [patch] = useAction((id: string, p: Record<string, unknown>) => store.update('habits', id, p))
  const [del] = useRemove('habits')

  const stats = useMemo((): HabitStat[] => habitStats(habits, data.habit_logs, today, w), [habits, data.habit_logs, today, w])
  const summary = useMemo(() => habitSummary(stats, day), [stats, day])
  const active: HabitStat[] = summary.active
  useOpenRecord({ loading, unconfirmed, error, refetch }, { habit: { rows: data.habits, open: (h) => { setDate(null); if (h.archived_at) setShowArchived(true); setMenu(stats.find((s) => s.habit.id === h.id) ?? null) } } })
  const visible = stats.filter((s) => showArchived || !s.habit.archived_at)
  const { levels } = useMemo(() => habitHeatmap(active, focus, today), [active, focus, today])

  // Finishing the last habit of the day earns confetti, once, as it happens.
  const confetti = useConfetti()
  const remaining = day === today && !loading && !unconfirmed ? summary.total - summary.doneToday : null
  const wasRemaining = useRef<number | null>(null)
  useEffect(() => {
    if (wasRemaining.current != null && wasRemaining.current > 0 && remaining === 0) confetti.fire()
    wasRemaining.current = remaining
  }, [remaining]) // eslint-disable-line react-hooks/exhaustive-deps -- as it happens: only a change of the numbers

  // A streak reaching a milestone gets its own moment.
  const lastStreaks = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    if (loading || unconfirmed) return // what another device did since is not "as it happens"
    const hit = stats.find((s) => {
      const before = lastStreaks.current?.get(s.habit.id)
      return before != null && s.current > before && STREAK_MILESTONES.includes(s.current)
    })
    if (hit) confetti.fire(`🔥 ${hit.current}${hit.unit} streak`)
    lastStreaks.current = new Map(stats.map((s) => [s.habit.id, s.current]))
  }, [stats, loading, unconfirmed]) // eslint-disable-line react-hooks/exhaustive-deps -- as it happens: only a change of the numbers

  const m = menu, h = m?.habit, mlog = m?.logs.find((l) => l.log_date === day)
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView ref={page} refreshControl={pullToRefresh(refreshing, refetch)} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <BannerSlot />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Txt variant="title">Habits</Txt>
          <Button title="＋ New" onPress={() => setForm({ open: true, habit: null })} />
        </View>
        <DataGate loading={loading} error={error} onRetry={refetch}>
          {stats.length === 0 ? (
            <EmptyState title="Build your first habit" description="Daily, weekly or on specific days. Check in with one tap and watch the streak grow." action={{ label: 'Create a habit', onPress: () => setForm({ open: true, habit: null }) }} />
          ) : (<>
            <Hero>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                <ProgressRing value={summary.total ? (summary.doneToday / summary.total) * 100 : 0} size={104} stroke={10} label={day === today ? 'Done today' : 'Done that day'}>
                  <AnimatedNumber value={`${summary.doneToday}/${summary.total}`} style={{ color: colors.foreground, fontSize: 24, fontWeight: '700', letterSpacing: -0.5 }} />
                </ProgressRing>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="heading">{day === today ? 'Done today' : 'Done that day'}</Txt>
                  <Txt variant="small" muted>{summary.total === summary.doneToday && summary.total > 0 ? 'Everything checked in. Nicely done.' : 'One tap a day builds the streak.'}</Txt>
                </View>
              </View>
            </Hero>
            <DateNav date={day} today={today} onChange={setDate} />
            <View style={{ gap: 10 }}>{visible.map((s) => <HabitRow key={s.habit.id} s={s} date={day} onMenu={setMenu} />)}</View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Txt muted variant="small">Show archived</Txt>
              <Switch accessibilityLabel="Show archived habits" value={showArchived} onValueChange={setShowArchived} trackColor={{ true: colors.primary }} />
            </View>
            {/* As on the web on a small screen, the check-ins come before the streak numbers: ticking today's habits is what the page is opened for. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <StatTile label="Best current streak" value={summary.bestCurrent.text} sub={summary.bestCurrent.habit?.name ?? 'across all habits'} />
              <StatTile label="Longest streak" value={summary.longest.text} sub={summary.longest.habit?.name ?? 'across all habits'} />
              <StatTile label="30-day completion" value={pctText(summary.avg30)} progress={summary.avg30 == null ? null : summary.avg30 * 100} />
            </View>
            <Card>
              <Txt variant="heading">Consistency</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
                <Chip label="All habits" selected={focus === 'all'} onPress={() => setFocus('all')} />
                {active.map((s) => <Chip key={s.habit.id} label={s.habit.name} color={s.habit.color} selected={focus === s.habit.id} onPress={() => setFocus(s.habit.id)} />)}
              </ScrollView>
              {levels.size === 0 ? <Txt muted>Check in on a habit and your heatmap starts filling in.</Txt> : <Heatmap levels={levels} today={today} weekStartsOn={w} selected={day} onSelect={setDate} />}
            </Card>
            <Card>
              <Txt variant="heading">Per-habit stats</Txt>
              {active.map((s) => (
                <View key={s.habit.id} style={{ gap: 6, paddingVertical: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text numberOfLines={1} style={{ color: colors.foreground, flex: 1 }}>{s.habit.name}</Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>Now {s.current}{s.unit} · Best {s.longest}{s.unit} · {pctText(s.rateAll)}</Text>
                  </View>
                  <ProgressBar value={(s.rateAll ?? 0) * 100} color={s.habit.color} label={`${s.habit.name} completion`} />
                </View>
              ))}
            </Card>
          </>)}
        </DataGate>
      </ScrollView>
      <ActionSheet visible={!!m} title={h?.name ?? ''} onClose={() => setMenu(null)} actions={h ? [
        { label: 'Skip this day', hidden: !!h.archived_at, onPress: () => setStatus(h.id, 'skipped') },
        { label: 'Rest day', hidden: !!h.archived_at, onPress: () => setStatus(h.id, 'rest') },
        { label: 'Clear check-in', hidden: !mlog, onPress: () => setStatus(h.id, null) },
        { label: 'Edit', onPress: () => setForm({ open: true, habit: h }) },
        { label: h.archived_at ? 'Restore' : 'Archive', onPress: () => patch(h.id, { archived_at: h.archived_at ? null : new Date().toISOString() }) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm(`Delete "${h.name}"?`, 'This permanently deletes the habit and its whole history. Archive it instead to keep the history.')) del(h.id) } },
      ] : []} />
      <HabitForm visible={form.open} habit={form.habit} today={today} onClose={() => setForm({ open: false, habit: null })} />
      {confetti.node}
    </SafeAreaView>
  )
}
