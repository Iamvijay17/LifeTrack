import { useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { addDays, formatMoney } from '@lifetrack/utils'
import { PRESETS, buildThenNow } from '@lifetrack/core/thenNow'
import { useTables } from '../../../src/hooks/useTables'
import { useHealthLogs } from '../../../src/features/health/useHealthLogs'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { MODULES } from '../../../src/lib/modules'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { Chip, DataGate, DateField, EmptyState, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { Card, Txt } from '../../../src/ui'
import { GroupCard, breakdownKey, describePeriods } from '../../../src/features/thennow/parts'
import type { ThenNow } from '../../../src/lib/coreTypes'

// The tables Insights reads, plus budgets. Habit pauses and Time Audit come from migrations that may not have run yet: each is read on its own and
// its error is ignored, so a missing table means "no data" for that group instead of an error for the screen.
const CORE = ['habits', 'habit_logs', 'study_sessions', 'focus_sessions', 'learning_topics', 'goals', 'milestones', 'job_applications', 'application_history', 'interview_events', 'workouts', 'exercise_logs', 'health_logs', 'transactions', 'tasks', 'budgets'] as const
const NONE: never[] = []

export default function ThenNow() {
  const { colors } = useTheme()
  const router = useRouter()
  const today = useToday()
  const { settings } = useSettings()
  const money = (p: number) => formatMoney(p, settings.currency)
  const { data, loading, refreshing, error, refetch } = useTables(...CORE)
  const healthLogs = useHealthLogs(data.health_logs)
  const pauses = useTables('habit_pauses').data.habit_pauses
  const time = useTables('time_entries', 'time_categories').data
  const [preset, setPreset] = useState('month')
  const [custom, setCustom] = useState({ from: addDays(today, -29), to: today })
  const [open, setOpen] = useState<string | null>(null)

  const result = useMemo(
    () => buildThenNow({ ...data, health_logs: healthLogs, habit_pauses: pauses ?? NONE, time_entries: time.time_entries ?? NONE, time_categories: time.time_categories ?? NONE },
      { preset, custom, today, tz: settings.timezone, nowMs: Date.now(), weekStartsOn: settings.week_starts_on, plan: settings.workout_plan ?? {} }) as unknown as ThenNow,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `data` is a new object every render; its arrays are what change
    [...CORE.map((t) => data[t]), healthLogs, pauses, time.time_entries, time.time_categories, preset, custom, today, settings.timezone, settings.week_starts_on, settings.workout_plan],
  )
  const periods = describePeriods(result)
  const s = result.summary

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
        <ModuleHeader title="Then vs Now" />
        <Txt muted>How you are doing against an earlier period, from your own records. Nothing is estimated.</Txt>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {PRESETS.map((p: { key: string; short: string }) => <Chip key={p.key} label={p.short} selected={preset === p.key} onPress={() => { setPreset(p.key); setOpen(null) }} />)}
        </View>
        <Text testID="preset-label" accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground, fontSize: 13 }}>{result.label}</Text>
        {preset === 'custom' ? (<>
          <DateField label="From" value={custom.from} onChange={(v) => v && setCustom({ ...custom, from: v })} />
          <DateField label="To" value={custom.to} onChange={(v) => v && setCustom({ ...custom, to: v })} />
        </>) : null}
        <DataGate loading={loading} error={error} onRetry={refetch}>
          {!result.hasAnyData ? (
            <EmptyState icon="git-compare-outline" title="Nothing to compare yet" description="Then vs Now is built only from what you record: study, workouts, spending, sleep, habits and time. Log a few days and your first comparison appears here." />
          ) : (<>
            <Card>
              <Txt variant="small" muted>Then · {periods.names[1]}</Txt>
              <Text testID="then-dates" style={{ color: colors.foreground, fontWeight: '600' }}>{periods.prev}</Text>
              <Txt variant="small" muted>Now · {periods.names[0]}</Txt>
              <Text testID="now-dates" style={{ color: colors.foreground, fontWeight: '600' }}>{periods.cur}</Text>
              {periods.note ? <Txt variant="small" muted>{periods.note}</Txt> : null}
            </Card>
            {result.future ? (
              <EmptyState icon="calendar-outline" title="This period has not started yet" description="Nothing is counted for days that have not happened. Pick another range." />
            ) : (<>
              <View testID="summary" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <StatTile label="Comparable" value={s.comparable} sub={`${s.unavailable} not available`} />
                <StatTile label="Better" value={s.better} sub="moved the right way" tone="success" />
                <StatTile label="Worse" value={s.worse} sub="moved the wrong way" />
                <StatTile label="Steady or neutral" value={s.same + s.changed} />
              </View>
              {result.groups.map((g) => (
                <GroupCard key={g.key} group={g} money={money} names={periods.names} history={result.history}
                  breakdown={result.breakdowns[breakdownKey(g.key) as string]}
                  openKey={open} onToggle={(k) => setOpen((o) => (o === k ? null : k))}
                  onOpen={MODULES.some((m) => m.href === g.mobile) ? () => router.push(g.mobile as never) : undefined} />
              ))}
            </>)}
            <Txt variant="small" muted>A dash is "no data", never zero. A change from zero is shown as new instead of a percentage.</Txt>
          </>)}
        </DataGate>
      </ScrollView>
    </SafeAreaView>
  )
}
