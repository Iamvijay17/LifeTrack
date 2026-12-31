import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { fmtDay, fmtDuration, fmtMl, fmtTimeOfDay, formatNumber, sleepMinutes } from '@lifetrack/utils'
import { addedCardioSteps } from '@lifetrack/core/fitness'
import { assertWaterCoversDrinks, drinksTotal, formWithDrinks, healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { healthSummary, signedKg } from '@lifetrack/core/health'
import { averageEnergy, sleepConsistency, sleepGoalOf } from '@lifetrack/core/sleep'
import { sameValue } from '@lifetrack/core/formChanges'
import { deleteLogNote, keepTouched, validateMainSleep } from '@lifetrack/core/healthWellness'
import { healthFormSchema, healthFormToPayload, healthToForm } from '@lifetrack/schemas'
import { api, store } from '../../../src/data/client'
import { useTable } from '../../../src/data/useTable'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useAuth } from '../../../src/providers/AuthProvider'
import { useToday } from '../../../src/hooks/useToday'
import { useFieldChain } from '../../../src/hooks/useFieldChain'
import { useFormDay } from '../../../src/hooks/useFormDay'
import { useAction } from '../../../src/hooks/useAction'
import { useZodForm } from '../../../src/hooks/useZodForm'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { HealthConnectCard, ImportedNote } from '../../../src/features/healthconnect/parts'
import { WaterSheet } from '../../../src/features/health/WaterSheet'
import { BodyCard } from '../../../src/features/health/BodyCard'
import { History } from '../../../src/features/health/History'
import { InsightsTab } from '../../../src/features/health/InsightsTab'
import { Rating, SleepDetails } from '../../../src/features/health/SleepDetails'
import { Trends } from '../../../src/features/health/Trends'
import { RemindersTab } from '../../../src/features/health/RemindersTab'
import { SleepTab } from '../../../src/features/health/SleepTab'
import { WaterTab } from '../../../src/features/health/WaterTab'
import { WellnessTab } from '../../../src/features/health/WellnessTab'
import { toastSaved } from '../../../src/features/smart/SmartToast'
import { usePagePart, type ScrollPage } from '../../../src/lib/toTop'
import { AsksBeforeLeaving } from '../../../src/ui/LeaveGuard'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { confirm } from '../../../src/ui/confirm'
import { Chip, DataGate, DateNav, StatTile, TimeField, pullToRefresh } from '../../../src/ui/controls'
import { ShowsFaults } from '../../../src/ui/faults'
import { AnimatedNumber, Gradient } from '../../../src/ui/motion'
import { Button, Card, Field, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'

const TABS = [['overview', 'Overview'], ['sleep', 'Sleep'], ['water', 'Water'], ['wellness', 'Mood'], ['insights', 'Insights'], ['reminders', 'Reminders']] as const
/** These are hidden rather than taken away when another tab is chosen, so that a half-typed check-in or a switch that is not saved yet is not lost. */
const HOLD_INPUT = ['wellness', 'insights', 'reminders']
const STARS = [[8, 14], [22, 34], [38, 10], [52, 26], [68, 12], [84, 30]]
/** The week's sleep, under a night sky. Stays dark in the light theme, because the night does. */
function NightHero({ value, sub, nights, goalHours }: { value: string; sub: string; nights: { d: string; label: string; sleep: number | null }[]; goalHours: number }) {
  const tallest = Math.max(goalHours, ...nights.map((n) => n.sleep ?? 0), 1)
  return (
    <View style={{ borderRadius: 22, overflow: 'hidden', padding: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
      <Gradient from="#0B1026" to="#1E1B4B" />
      {STARS.map(([x, y]) => <View key={`${x}-${y}`} style={{ position: 'absolute', left: `${x}%`, top: `${y}%`, width: 2, height: 2, borderRadius: 1, backgroundColor: '#FFFFFF', opacity: 0.7 }} />)}
      <View style={{ position: 'absolute', right: 18, top: 16, width: 42, height: 42, borderRadius: 21, backgroundColor: '#FDE68A', overflow: 'hidden' }}>
        <View style={{ position: 'absolute', right: -6, top: -6, width: 34, height: 34, borderRadius: 17, backgroundColor: '#141943' }} />
      </View>
      <Text style={{ color: '#BAE6FD', fontSize: 13, fontWeight: '500' }}>Avg sleep (7 days)</Text>
      <AnimatedNumber value={value} style={{ color: '#FFFFFF', fontSize: 36, fontWeight: '700', letterSpacing: -1, marginTop: 4 }} />
      <Text style={{ color: '#CBD5E1', fontSize: 12, marginTop: 2 }}>{sub}</Text>
      <View accessibilityElementsHidden style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 64, marginTop: 14 }}>
        {nights.map((n) => <View key={n.d} style={{ flex: 1, height: `${((n.sleep ?? 0) / tallest) * 100}%`, minHeight: n.sleep ? 4 : 0, borderTopLeftRadius: 5, borderTopRightRadius: 5, backgroundColor: '#7DD3FC' }} />)}
      </View>
      <View accessibilityElementsHidden style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
        {nights.map((n) => <Text key={n.d} style={{ flex: 1, textAlign: 'center', color: '#94A3B8', fontSize: 10 }}>{n.label[0]}</Text>)}
      </View>
    </View>
  )
}

export default function HealthPage() {
  return <AsksBeforeLeaving><Health /></AsksBeforeLeaving>
}

function Health() {
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const { session } = useAuth()
  const { data, loading, refreshing, error, refetch } = useTables('health_logs', 'workouts')
  const [day, setDate, keepDay] = useFormDay(today)
  const [water, setWater] = useState(false)
  const [tab, setTab] = useState<string>('overview')
  const asked = useLocalSearchParams<{ tab?: string }>()?.tab // where the weekly recap notification leads
  useEffect(() => { if (TABS.some(([key]) => key === asked)) setTab(asked as string) }, [asked])
  const [opened, setOpened] = useState<string[]>([])
  if (HOLD_INPUT.includes(tab) && !opened.includes(tab)) setOpened([...opened, tab])
  const page = useRef<ScrollPage>(null)
  const daily = usePagePart(page)
  const chain = useFieldChain(['water_ml', 'steps'], ['weight_kg', 'notes'])
  const log = data.health_logs.find((h) => h.log_date === day)
  const { rows: drinks } = useTable('water_logs')
  const drinksMl = drinksTotal(drinks, day)
  // What every tab shows: a day's water is never less than its logged drinks (the same number Food & Nutrition shows).
  const logs = useMemo((): RowOf<'health_logs'>[] => healthLogsWithDrinks(data.health_logs, drinks), [data.health_logs, drinks])
  const { values, errors, set, reset, validate, guard } = useZodForm(healthFormSchema, healthToForm(null))
  const { rows: sessions } = useTable('sleep_sessions')
  const baseline = useRef(healthToForm(null))
  const shownDay = useRef(day)
  const stored = () => formWithDrinks(healthToForm(log), drinksMl)
  // A different day replaces the form; a change to this one (water added, another device) keeps what has been typed and not saved.
  useEffect(() => {
    const next = stored()
    reset(shownDay.current !== day ? next : (keepTouched(values, baseline.current, next) as typeof next))
    baseline.current = next
    shownDay.current = day
  }, [day, log?.id, log?.updated_at, drinksMl]) // eslint-disable-line react-hooks/exhaustive-deps -- what is typed and the row itself are read as they are when one of these changes
  // After every render: a save makes the form clean by moving the baseline, which is not state.
  useEffect(() => { keepDay(!sameValue(values, baseline.current)) })
  const liveSleep = sleepMinutes(values.bedtime, values.wake_time)

  const [save, saving] = useAction(async () => {
    const v = validate()
    if (!v) return
    assertWaterCoversDrinks(v.water_ml, drinksMl)
    validateMainSleep({ log_date: day, bedtime: v.bedtime, wake_time: v.wake_time }, sessions, log)
    await api.saveHealth(day, healthFormToPayload(v, log), healthFormToPayload(stored(), log))
    if (shownDay.current === day) baseline.current = values
    toastSaved('Health log saved')
  })
  const [del] = useAction(async (id: string) => {
    await store.remove('health_logs', id)
    // The drinks outlive the log, so the day keeps their water. Not added up by the server, so that it can wait for a connection as the deletion can.
    if (drinksMl) await api.saveHealth(day, { water_ml: drinksMl })
  }, { errorTitle: 'Could not delete' })
  // The daily log is far above the list it is chosen from.
  const openDay = async (d: string) => { if (await setDate(d)) daily.show() }
  const kept = (name: string, view: ReactNode) => (opened.includes(name) ? <View style={{ display: tab === name ? 'flex' : 'none' }}>{view}</View> : null)
  const h = useMemo(() => healthSummary(logs, today), [logs, today])
  const cardio = addedCardioSteps(h.todayLog, data.workouts, today)
  const stepsToday = (h.todayLog?.steps ?? 0) + cardio
  const sleepGoal = sleepGoalOf(settings)
  const { consistency, energy } = useMemo(() => {
    const recent = h.history.slice(0, 14) // the 14 newest logs
    return { consistency: sleepConsistency(recent, { goalMinutes: sleepGoal }), energy: averageEnergy(recent) }
  }, [h, sleepGoal])

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView ref={page} refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Sleep & Health" action={<Button title="Log water" variant="ghost" onPress={() => setWater(true)} />} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityLabel="Health sections">
            {TABS.map(([key, label]) => <Chip key={key} label={label} selected={tab === key} onPress={() => setTab(key)} />)}
          </ScrollView>
          {tab === 'sleep' ? <SleepTab logs={logs} today={today} goalMinutes={sleepGoal} /> : null}
          {tab === 'water' ? <WaterTab logs={logs} today={today} goalMl={settings.water_goal_ml} /> : null}
          {kept('insights', <InsightsTab logs={logs} workouts={data.workouts} today={today} settings={settings} />)}
          {kept('reminders', <RemindersTab />)}
          {kept('wellness', <WellnessTab logs={logs} today={today} settings={settings} />)}
          <View style={{ gap: 14, display: tab === 'overview' ? 'flex' : 'none' }}>
          <NightHero
            value={h.avgSleepMinutes == null ? '—' : fmtDuration(h.avgSleepMinutes)}
            sub={h.nightsLogged ? `goal ${fmtDuration(sleepGoal)} · ${h.nightsLogged} night${h.nightsLogged === 1 ? '' : 's'}` : 'No sleep logged'}
            nights={h.week}
            goalHours={sleepGoal / 60}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <StatTile label="Water today" value={fmtMl(h.todayLog?.water_ml)} sub={settings.water_goal_ml ? `goal ${fmtMl(settings.water_goal_ml)}` : undefined} progress={settings.water_goal_ml ? ((h.todayLog?.water_ml ?? 0) / settings.water_goal_ml) * 100 : null} />
            <StatTile label="Steps today" value={formatNumber(stepsToday)} sub={settings.steps_goal ? `goal ${formatNumber(settings.steps_goal)}${cardio > 0 ? ` · incl. ~${formatNumber(cardio)} cardio` : ''}` : undefined} progress={settings.steps_goal ? (stepsToday / settings.steps_goal) * 100 : null} />
            <StatTile label="Latest weight" value={h.latestWeight != null ? `${h.latestWeight} kg` : '—'} sub={h.weightChange != null ? `${signedKg(h.weightChange)} since first log` : undefined} />
          </View>

          <View ref={daily.ref} collapsable={false}><ShowsFaults refused={guard.refused} list={page}><Card>
            <Txt variant="heading">Daily log</Txt>
            <DateNav date={day} today={today} onChange={setDate} />
            <ImportedNote log={log} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TimeField label="Bedtime" value={values.bedtime} onChange={(v) => set('bedtime', v)} error={errors.bedtime} clearable />
              <TimeField label="Wake-up" value={values.wake_time} onChange={(v) => set('wake_time', v)} error={errors.wake_time} clearable />
            </View>
            {liveSleep != null ? <View accessibilityLiveRegion="polite"><Txt>Sleep: {fmtDuration(liveSleep)}</Txt></View> : null}
            <SleepDetails key={day} values={values} errors={errors} set={set} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <View style={{ flex: 1 }}><Field {...chain('water_ml')} label="Water (ml)" value={values.water_ml} onChangeText={(t) => set('water_ml', t)} error={errors.water_ml} keyboardType="number-pad" /></View>
              <View style={{ flex: 1 }}><Field {...chain('steps')} label="Steps" value={values.steps} onChangeText={(t) => set('steps', t)} error={errors.steps} keyboardType="number-pad" /></View>
            </View>
            <Rating label="Energy level" hint="1 low · 5 high" value={values.energy_level} onChange={(v) => set('energy_level', v)} />
            <Field {...chain('weight_kg')} label="Weight (kg)" value={values.weight_kg} onChangeText={(t) => set('weight_kg', t)} error={errors.weight_kg} keyboardType="decimal-pad" />
            <Field {...chain('notes')} label="Notes" value={values.notes} onChangeText={(t) => set('notes', t)} multiline numberOfLines={2} style={{ minHeight: 64, textAlignVertical: 'top', paddingTop: 12 }} />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              {log ? <View style={{ flex: 1 }}><Button title="Delete" variant="ghost" onPress={async () => { if (await confirm(`Delete the log for ${fmtDay(day, 'd MMM')}?`, deleteLogNote(log, drinksMl))) del(log.id) }} /></View> : null}
              <View style={{ flex: 2 }}><Button title={log ? 'Update log' : 'Save log'} onPress={save} loading={saving} /></View>
            </View>
          </Card></ShowsFaults></View>

          <Trends
            logs={logs}
            workouts={data.workouts}
            today={today}
            weekStartsOn={settings.week_starts_on}
            waterGoal={settings.water_goal_ml}
            stepsGoal={settings.steps_goal}
            sleepGoal={sleepGoal}
            facts={[
              ['Goal', fmtDuration(sleepGoal)],
              ['Met goal', consistency.nightsLogged ? `${consistency.nightsMetGoal} of ${consistency.nightsLogged}` : null],
              ['Usual bedtime', fmtTimeOfDay(consistency.avgBedtime)],
              ['Usual wake-up', fmtTimeOfDay(consistency.avgWake)],
              ['Regularity', consistency.label],
              ['Consistency score', consistency.score != null ? `${consistency.score} / 100` : null],
              ['Avg energy', energy != null ? `${energy} / 5` : null],
            ]}
          />
          <HealthConnectCard userId={session?.user?.id ?? null} tz={settings.timezone} />
          <BodyCard logs={logs} latestKg={h.latestWeight} today={today} />
          <History logs={logs} today={today} goalMinutes={sleepGoal} onSelect={openDay} />
          </View>
        </DataGate>
      </ScrollView>
      <WaterSheet visible={water} onClose={() => setWater(false)} date={today} current={h.todayLog?.water_ml ?? 0} goal={settings.water_goal_ml} />
    </SafeAreaView>
  )
}
