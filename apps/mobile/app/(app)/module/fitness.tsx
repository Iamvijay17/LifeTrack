import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { compareText, fmtDay, fmtDuration, formatNumber, weekday } from '@lifetrack/utils'
import { bestEstimates, estimateText, MAX_ESTIMATE_REPS, personalRecords, recordText } from '@lifetrack/core/records'
import { DAY_NAMES, dayStatus, exerciseGroups, fitnessWeek, measurementLine, offDayWorkout, planFor, sortedHistory, summarizeSets, todayHeadline, weightHistory, workoutMeta } from '@lifetrack/core/fitness'
import { store } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useAction } from '../../../src/hooks/useAction'
import { useAddOnce } from '../../../src/hooks/useAddOnce'
import { useWanted } from '../../../src/hooks/useWanted'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ExerciseDatabase } from '../../../src/features/fitness/ExerciseDatabase'
import { ExerciseProgressSheet } from '../../../src/features/fitness/ExerciseProgressSheet'
import { ExerciseForm, MeasurementForm, RoutineForm, WorkoutForm } from '../../../src/features/fitness/forms'
import { SupersetBlocks } from '../../../src/features/fitness/Superset'
import { BarChart, LineChart } from '../../../src/ui/charts'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, EmptyState, Segmented, SelectField, StatTile, pullToRefresh, type SelectOption } from '../../../src/ui/controls'
import { details } from '../../../src/ui/details'
import { AnimatedNumber, Hero } from '../../../src/ui/motion'
import { Button, Card, Txt } from '../../../src/ui'
import type { Insert, RowOf } from '../../../src/data/rows'
import type { ExerciseGroups, PersonalRecord, WeightHistory } from '../../../src/lib/coreTypes'

type Tab = 'week' | 'routines' | 'history' | 'library' | 'body'
type Menu = { kind: 'workout'; item: RowOf<'workouts'> } | { kind: 'routine'; item: RowOf<'routines'> } | { kind: 'exercise'; item: RowOf<'exercises'> } | { kind: 'measurement'; item: RowOf<'body_measurements'> }

const PAGE = 100

/** What is planned for a weekday. The choice shows at once, and another day can be chosen while it is being saved. */
function PlanField({ label, value, options, onSave }: { label: string; value: string; options: SelectOption[]; onSave: (v: string) => unknown }) {
  const [shown, want, saving] = useWanted(value)
  return <SelectField label={label} value={shown} options={options} onChange={(v) => { if (!saving) want(v, onSave(v)) }} />
}

export default function Fitness() {
  const { colors } = useTheme()
  const today = useToday()
  const { settings, save: saveSettings } = useSettings()
  const w = settings.week_starts_on
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('workouts', 'exercise_logs', 'routines', 'exercises', 'body_measurements', 'health_logs')
  const [tab, setTab] = useState<Tab>('week')
  const [libView, setLibView] = useState<'mine' | 'database'>('mine')
  const [wForm, setWForm] = useState<{ open: boolean; workout: RowOf<'workouts'> | null; date: string; routineId: string | null }>({ open: false, workout: null, date: today, routineId: null })
  const [rForm, setRForm] = useState<{ open: boolean; routine: RowOf<'routines'> | null }>({ open: false, routine: null })
  const [eForm, setEForm] = useState(false)
  const [mForm, setMForm] = useState(false)
  const [progress, setProgress] = useState({ open: false, exercise: '' })
  const [openId, setOpenId] = useState<string | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [del] = useAction((table: string, id: string) => store.remove(table, id), { errorTitle: 'Could not delete' })
  const [addOff, settingOff] = useAddOnce('workouts')
  const setOff = (status: 'rest' | 'skipped', date: string) => addOff(`${status} ${date}`, offDayWorkout(status, date) as Insert<'workouts'>)
  const [setPlan] = useAction((dow: string, value: string) => saveSettings({ workout_plan: { ...settings.workout_plan, [dow]: value || null } }), { per: (dow) => dow })

  const routines = data.routines.filter((r) => !r.archived_at)
  const plan = useMemo(() => settings.workout_plan ?? {}, [settings.workout_plan])
  const fw = useMemo(() => fitnessWeek({ workouts: data.workouts, logs: data.exercise_logs, plan, today, weekStartsOn: w }), [data.workouts, data.exercise_logs, plan, today, w])
  const { weekDays, byWorkout, stats, weeks, completed } = fw
  const wh = useMemo((): WeightHistory => weightHistory(data.health_logs), [data.health_logs])
  const todayDone = data.workouts.filter((x) => x.workout_date === today)
  const planToday = planFor(today, plan, routines)
  const history: RowOf<'workouts'>[] = sortedHistory(data.workouts)
  const records = useMemo((): PersonalRecord[] => personalRecords(data.exercise_logs, data.workouts), [data.exercise_logs, data.workouts])
  const estimates = useMemo(() => bestEstimates(data.exercise_logs, data.workouts), [data.exercise_logs, data.workouts])
  const { lib, groups }: ExerciseGroups = exerciseGroups(data.exercises)
  const m = menu
  // In the list a tap unfolds the workout's sets and Actions… opens its sheet: a link does both, so the sets are there once the sheet is closed.
  useOpenRecord({ loading, unconfirmed, error, refetch }, { workout: { rows: data.workouts, open: (x) => { setTab('history'); setOpenId(x.id); setMenu({ kind: 'workout', item: x }) } } })

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Gym & Fitness" action={<Button title="＋ Log" onPress={() => setWForm({ open: true, workout: null, date: today, routineId: null })} />} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          <Hero>
            <Txt variant="small" muted>Workouts this week</Txt>
            <AnimatedNumber value={stats.count} style={{ color: colors.foreground, fontSize: 44, fontWeight: '800', letterSpacing: -1.5 }} />
            <Txt variant="small" muted>{stats.planned ? `${stats.hit}/${stats.planned} planned days done` : 'no days planned yet'}</Txt>
            <View accessibilityElementsHidden style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
              {weekDays.map((d: string) => {
                const trained = completed.some((x) => x.workout_date === d)
                return (
                  <View key={d} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                    <Text style={{ color: d === today ? colors.foreground : colors.mutedForeground, fontSize: 10, fontWeight: '600' }}>{fmtDay(d, 'EEEEE')}</Text>
                    <View style={{ width: '100%', maxWidth: 38, aspectRatio: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: trained ? '#F97316' : colors.muted, borderWidth: d === today ? 2 : 0, borderColor: '#F97316' }}>
                      {trained ? <Text style={{ color: '#FFFFFF', fontWeight: '800' }}>✓</Text> : null}
                    </View>
                  </View>
                )
              })}
            </View>
          </Hero>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <StatTile label="Training time" value={fmtDuration(stats.minutes)} sub={stats.cardio ? `${fmtDuration(stats.cardio)} cardio` : 'this week'} />
            <StatTile label="Volume" value={`${formatNumber(Math.round(stats.vol))} kg`} sub="reps × weight, this week" />
            <StatTile label="Body weight" value={wh.latest ? `${wh.latest.weight_kg} kg` : '—'} sub={wh.latest ? `as of ${fmtDay(wh.latest.log_date, 'd MMM')}` : 'not logged yet'} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ minWidth: 340 }}>
              <Segmented value={tab} onChange={setTab} options={[{ value: 'week', label: 'Week' }, { value: 'routines', label: 'Routines' }, { value: 'history', label: 'History' }, { value: 'library', label: 'Exercises' }, { value: 'body', label: 'Body' }]} />
            </View>
          </ScrollView>

          {tab === 'week' ? (<>
            <Card>
              <Txt variant="heading">Today</Txt>
              <Text style={{ color: colors.foreground, fontSize: 20, fontWeight: '600' }}>{todayHeadline(todayDone, planToday)}</Text>
              {!todayDone.length ? (
                <View style={{ gap: 8, marginTop: 6 }}>
                  <Button title="Log workout" onPress={() => setWForm({ open: true, workout: null, date: today, routineId: null })} />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}><Button title="Rest day" variant="ghost" disabled={settingOff} onPress={() => setOff('rest', today)} /></View>
                    <View style={{ flex: 1 }}><Button title="Skip" variant="ghost" disabled={settingOff} onPress={() => setOff('skipped', today)} /></View>
                  </View>
                </View>
              ) : null}
              {todayDone.some((x) => x.status !== 'completed') ? <Button title="Undo" variant="ghost" onPress={() => todayDone.filter((x) => x.status !== 'completed').forEach((x) => { void del('workouts', x.id) })} /> : null}
            </Card>
            <Card>
              <Txt variant="heading">Weekly plan</Txt>
              <Txt variant="small" muted>Choose a routine, rest, or leave flexible</Txt>
              {weekDays.map((d: string) => {
                const dow = String(weekday(d)), st = dayStatus(d, data.workouts)
                return (
                  <View key={d} style={{ paddingVertical: 6, gap: 4, backgroundColor: d === today ? colors.accent : 'transparent', borderRadius: 8, paddingHorizontal: 6 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={{ color: colors.foreground, fontWeight: '600' }}>{DAY_NAMES[Number(dow)].slice(0, 3)} · {fmtDay(d, 'd MMM')}{d === today ? '  TODAY' : ''}</Text>
                      {st ? <Badge tone={st === 'done' ? 'success' : 'neutral'}>{st === 'done' ? 'Done' : st === 'rest' ? 'Rest' : 'Skipped'}</Badge> : null}
                    </View>
                    <PlanField label={`Plan for ${DAY_NAMES[Number(dow)]}`} value={plan[dow] ?? ''} onSave={(v) => setPlan(dow, v)}
                      options={[{ value: '', label: 'Flexible' }, { value: 'rest', label: 'Rest day' }, ...routines.map((r) => ({ value: r.id, label: r.name }))]} />
                  </View>
                )
              })}
              {routines.length === 0 ? <Txt variant="small" muted>Create a routine in the Routines tab to assign it to days.</Txt> : null}
            </Card>
            <Card><Txt variant="heading">Workouts per week</Txt><BarChart data={weeks.map((x) => ({ label: x.label, value: x.workouts }))} color={colors.success} summary={`Workouts per week: ${weeks.map((x) => `${x.label} ${x.workouts}`).join(', ')}`} /></Card>
          </>) : null}

          {tab === 'routines' ? (<>
            <Button title="New routine" variant="ghost" onPress={() => setRForm({ open: true, routine: null })} />
            {routines.length === 0 ? <EmptyState title="No routines yet" description="Build your own routines — push/pull/legs, full body, anything. Then assign them to days." action={{ label: 'Create routine', onPress: () => setRForm({ open: true, routine: null }) }} />
              : routines.map((r) => (
                <Card key={r.id} onPress={() => setMenu({ kind: 'routine', item: r })}>
                  <Text style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{r.name}</Text>
                  <SupersetBlocks exercises={r.exercises}>{(e, i) => <Txt key={i} variant="small" muted>{e.name} · {e.sets}×{e.reps}{Number(e.weight_kg) ? ` @ ${e.weight_kg}kg` : ''}</Txt>}</SupersetBlocks>
                </Card>
              ))}
          </>) : null}

          {tab === 'history' && records.length > 0 ? (
            <Card>
              <Txt variant="heading">Personal records</Txt>
              {records.slice(0, 5).map((r) => (
                <Pressable key={r.name} accessibilityRole="button" accessibilityLabel={[`Progress of ${r.name}: ${recordText(r)}`, estimates.has(r.name) && estimateText(estimates.get(r.name)), fmtDay(r.date, 'd MMM yyyy')].filter(Boolean).join(', ')} onPress={() => setProgress({ open: true, exercise: r.name })}
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 6, minHeight: 44 }}>
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '500' }}>{r.name}</Text>
                    <Txt variant="small" muted>{fmtDay(r.date, 'd MMM yyyy')}</Txt>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: colors.foreground, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{recordText(r)}</Text>
                    {estimates.has(r.name) ? <Txt variant="small" muted>{estimateText(estimates.get(r.name))}</Txt> : null}
                  </View>
                </Pressable>
              ))}
              {records.slice(0, 5).some((r) => estimates.has(r.name)) ? <Txt variant="small" muted>{`Est. 1RM is an estimate of the most you could lift once (Epley formula, sets of 1–${MAX_ESTIMATE_REPS} reps), not a tested maximum.`}</Txt> : null}
              <Button title="Exercise progress" variant="ghost" onPress={() => setProgress({ open: true, exercise: records[0].name })} />
            </Card>
          ) : null}
          {tab === 'history' ? (history.length === 0
            ? <EmptyState title="No workouts logged" description="Your sets, reps and weights will be listed here." />
            : (<>{history.slice(0, limit).map((x) => {
              const sets = byWorkout.get(x.id) ?? [], open = openId === x.id
              return (
                <Card key={x.id}>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpenId(open ? null : x.id)} onLongPress={() => setMenu({ kind: 'workout', item: x })}>
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                      <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '600', flex: 1 }}>{x.name}</Text>
                      {x.status !== 'completed' ? <Badge>{x.status === 'rest' ? 'Rest day' : 'Skipped'}</Badge> : null}
                      <Text style={{ color: colors.mutedForeground }}>{open ? '▴' : '▾'}</Text>
                    </View>
                    <Txt variant="small" muted>{workoutMeta(x, sets)}</Txt>
                  </Pressable>
                  {open ? (<View style={{ gap: 4, marginTop: 6 }}>
                    <SupersetBlocks exercises={summarizeSets(sets) as { name: string; text: string }[]}>{(e, i) => <Text key={i} style={{ color: colors.foreground }}><Text style={{ fontWeight: '700' }}>{e.name}</Text> <Text style={{ color: colors.mutedForeground }}>{e.text}</Text></Text>}</SupersetBlocks>
                    {!sets.length ? <Txt muted>{x.notes || 'No sets recorded.'}</Txt> : null}
                    <Button title="Actions…" variant="ghost" onPress={() => setMenu({ kind: 'workout', item: x })} />
                  </View>) : null}
                </Card>
              )
            })}
              {history.length > limit ? <Button title={`Show more (${history.length - limit})`} variant="ghost" onPress={() => setLimit(limit + PAGE)} /> : null}
            </>)) : null}

          {tab === 'library' ? (<>
            <Segmented value={libView} onChange={setLibView} options={[{ value: 'mine', label: 'My exercises' }, { value: 'database', label: 'Exercise database' }]} />
            {libView === 'database' ? <ExerciseDatabase library={lib} /> : null}
            {libView === 'mine' ? <Button title="New exercise" variant="ghost" onPress={() => setEForm(true)} /> : null}
            {libView === 'mine' ? <>
            {groups.map(({ group, items }) => (
              <View key={group} style={{ gap: 6 }}>
                <Text accessibilityRole="header" style={{ color: colors.mutedForeground, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 }}>{group}</Text>
                {items.map((e) => (
                  <Pressable key={e.id} accessibilityRole="button" accessibilityLabel={`Options for ${e.name}`} accessibilityValue={details(e.equipment)} onPress={() => setMenu({ kind: 'exercise', item: e })} style={{ minHeight: 44, justifyContent: 'center' }}>
                    <Text style={{ color: colors.foreground }}>{e.name}{e.equipment ? <Text style={{ color: colors.mutedForeground }}> · {e.equipment}</Text> : null}</Text>
                  </Pressable>
                ))}
              </View>
            ))}
            {lib.length === 0 ? <EmptyState title="No exercises" description="Add the exercises you use, or browse the exercise database." action={{ label: 'Browse the database', onPress: () => setLibView('database') }} /> : null}
            </> : null}
          </>) : null}

          {tab === 'body' ? (<>
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Txt variant="heading">Weight trend</Txt><Button title="Log" variant="ghost" onPress={() => setMForm(true)} /></View>
              {wh.series.length < 2 ? <Txt muted>Log weight on two or more days to see a trend.</Txt> : <LineChart data={wh.series.map((p) => ({ label: p.label, value: p.kg }))} unit=" kg" summary={`Weight trend, latest ${wh.latest?.weight_kg} kg`} />}
            </Card>
            <Card>
              <Txt variant="heading">Measurements</Txt>
              {data.body_measurements.length === 0 ? <Txt muted>No measurements yet.</Txt> : [...data.body_measurements].sort((a, b) => compareText(b.measured_on, a.measured_on)).map((x) => (
                <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={`Options for ${fmtDay(x.measured_on, 'd MMMM yyyy')}`} accessibilityValue={details(measurementLine(x))} onPress={() => setMenu({ kind: 'measurement', item: x })} style={{ paddingVertical: 8, minHeight: 44 }}>
                  <Text style={{ color: colors.foreground, fontWeight: '600' }}>{fmtDay(x.measured_on, 'd MMM yyyy')}</Text>
                  <Txt variant="small" muted>{measurementLine(x) || '—'}</Txt>
                </Pressable>
              ))}
            </Card>
          </>) : null}
        </DataGate>
      </ScrollView>

      <ActionSheet visible={!!m} title={m ? (m.kind === 'workout' ? m.item.name : m.kind === 'measurement' ? fmtDay(m.item.measured_on, 'd MMM yyyy') : m.item.name) : ''} onClose={() => setMenu(null)} actions={!m ? [] : m.kind === 'workout' ? [
          { label: 'Edit', hidden: m.item.status !== 'completed', onPress: () => setWForm({ open: true, workout: m.item, date: m.item.workout_date, routineId: null }) },
          { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this workout?', `${m.item.name} · ${fmtDay(m.item.workout_date)}. Its sets are deleted too.`)) del('workouts', m.item.id) } },
        ] : m.kind === 'routine' ? [
          { label: 'Start workout', onPress: () => setWForm({ open: true, workout: null, date: today, routineId: m.item.id }) },
          { label: 'Edit', onPress: () => setRForm({ open: true, routine: m.item }) },
          { label: 'Delete', destructive: true, onPress: async () => { if (await confirm(`Delete ${m.item.name}?`, 'Logged workouts stay in your history.')) del('routines', m.item.id) } },
        ] : m.kind === 'exercise' ? [{ label: 'Remove from library', destructive: true, onPress: async () => { if (await confirm(`Remove ${m.item.name} from the library?`, 'Past workouts keep the exercise name.')) del('exercises', m.item.id) } }]
        : [{ label: 'Delete entry', destructive: true, onPress: async () => { if (await confirm('Delete this entry?')) del('body_measurements', m.item.id) } }]} />
      <ExerciseProgressSheet visible={progress.open} exercise={progress.exercise} records={records} logs={data.exercise_logs} workouts={data.workouts} onClose={() => setProgress((p) => ({ ...p, open: false }))} />
      <WorkoutForm visible={wForm.open} workout={wForm.workout} sets={wForm.workout ? byWorkout.get(wForm.workout.id) ?? [] : []} routines={routines} library={lib} date={wForm.date} routineId={wForm.routineId} onClose={() => setWForm((f) => ({ ...f, open: false }))} />
      <RoutineForm visible={rForm.open} routine={rForm.routine} library={lib} onClose={() => setRForm({ open: false, routine: null })} />
      <ExerciseForm visible={eForm} onClose={() => setEForm(false)} />
      <MeasurementForm visible={mForm} today={today} onClose={() => setMForm(false)} />
    </SafeAreaView>
  )
}
