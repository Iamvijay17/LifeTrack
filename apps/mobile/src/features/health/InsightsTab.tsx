import { useMemo, useState } from 'react'
import { Switch, Text, View } from 'react-native'
import {
  INSIGHT_NOTE, INSIGHT_WINDOWS, MIN_GROUP_DAYS, RECAP_PERIODS, formatRecapChange, formatRecapValue,
  healthComparisons, healthNotices, healthRecap, healthRecapPrefs, insightGoals,
} from '@lifetrack/core/healthInsights'
import { fmtDay } from '@lifetrack/utils'
import { useAction } from '../../hooks/useAction'
import { useSettings, type Settings } from '../../hooks/useSettings'
import { useTheme } from '../../providers/ThemeProvider'
import { toastSaved } from '../smart/SmartToast'
import { ChipGroup, Segmented, TimeField } from '../../ui/controls'
import { useUnsaved } from '../../ui/LeaveGuard'
import { Button, Card, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type Props = { logs: RowOf<'health_logs'>[]; workouts: RowOf<'workouts'>[]; today: string; settings: Settings }

function Recap({ logs, workouts, today, sleepGoal }: { logs: RowOf<'health_logs'>[]; workouts: RowOf<'workouts'>[]; today: string; sleepGoal: number }) {
  const { colors } = useTheme()
  const [days, setDays] = useState('7')
  const recap = useMemo(() => healthRecap({ logs, workouts }, { today, days: Number(days), sleepGoal }), [logs, workouts, today, days, sleepGoal])
  return (
    <Card>
      <Txt variant="heading">Health recap</Txt>
      <Segmented value={days} onChange={setDays} options={RECAP_PERIODS} />
      <Txt variant="small" muted>{fmtDay(recap.from, 'd MMM')} – {fmtDay(recap.to, 'd MMM')}, beside {fmtDay(recap.prevFrom, 'd MMM')} – {fmtDay(recap.prevTo, 'd MMM')}. Water and steps leave out today, which is still going.</Txt>
      {!recap.any ? <Txt muted>Nothing was logged in this period.</Txt> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 }}>
          {recap.rows.map((row) => (
            <View key={row.key} style={{ flexBasis: '45%', flexGrow: 1 }}>
              <Txt variant="small" muted>{row.label}</Txt>
              <Text style={{ color: row.value == null ? colors.mutedForeground : colors.foreground, fontWeight: row.value == null ? '400' : '500' }}>{formatRecapValue(row.kind, row.value, row.days)}</Text>
              {row.value != null ? <Txt variant="small" muted>{formatRecapChange(row) ?? `${row.days} day${row.days === 1 ? '' : 's'} logged`}</Txt> : null}
            </View>
          ))}
        </View>
      )}
    </Card>
  )
}

type Prefs = ReturnType<typeof healthRecapPrefs>
function RecapReminder() {
  const { colors } = useTheme()
  const { settings, save } = useSettings()
  const [draft, setDraft] = useState<Prefs | null>(null)
  const prefs: Prefs = draft ?? healthRecapPrefs(settings)
  const [before, setBefore] = useState<Prefs | null>(null) // what the draft started from: only what differs from it is saved
  const set = (patch: Partial<Prefs>) => { if (!draft) setBefore(prefs); setDraft({ ...prefs, ...patch }) }
  const [submit, saving] = useAction(async () => {
    await save({ habit_prefs: { ...settings.habit_prefs, health_recap: prefs } }, { ...settings, habit_prefs: { ...settings.habit_prefs, health_recap: before ?? prefs } })
    setBefore(prefs)
    setDraft((d) => (d === prefs ? null : d)) // a change made meanwhile stays, to be saved next
    toastSaved('Recap reminder saved')
  })
  useUnsaved(!!draft)
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.foreground, fontWeight: '500' }}>Weekly recap reminder</Text>
          <Txt variant="small" muted>One notification a week, when at least three nights were logged. It shows no health figures.</Txt>
        </View>
        <Switch accessibilityLabel="Weekly recap reminder" value={prefs.on} onValueChange={(on) => set({ on })} />
      </View>
      {prefs.on ? (
        <View style={{ gap: 8 }}>
          <ChipGroup label="Day" value={String(prefs.weekday)} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))} onChange={(v) => set({ weekday: Number(v) })} />
          <View style={{ flexDirection: 'row' }}><TimeField label="Recap time" value={prefs.time} onChange={(time) => set({ time })} /></View>
        </View>
      ) : null}
      <Button title="Save reminder" loading={saving} disabled={!draft} onPress={() => submit()} />
    </Card>
  )
}

/** The recap, this week's observations, comparisons between the person's own days, and the weekly reminder. */
export function InsightsTab({ logs, workouts, today, settings }: Props) {
  const { colors } = useTheme()
  const { sleepGoal, waterGoal, stepsGoal } = insightGoals(settings)
  const [days, setDays] = useState('90')
  const notices = useMemo(() => healthNotices({ logs }, { today, sleepGoal, waterGoal }), [logs, today, sleepGoal, waterGoal])
  const result = useMemo(
    () => healthComparisons({ logs, workouts }, { today, days: Number(days), sleepGoal, waterGoal, stepsGoal }),
    [logs, workouts, today, days, sleepGoal, waterGoal, stepsGoal],
  )
  return (
    <View style={{ gap: 14 }}>
      <Recap logs={logs} workouts={workouts} today={today} sleepGoal={sleepGoal} />
      <Card>
        <Txt variant="heading">Worth noticing this week</Txt>
        {!notices.length ? <Txt muted>Nothing stands out from what was logged.</Txt> : notices.map((n) => (
          <View key={n.key} style={{ borderWidth: 1, borderColor: n.tone === 'good' ? colors.success : colors.border, borderRadius: 12, padding: 10 }}>
            <Txt>{n.text}</Txt>
          </View>
        ))}
      </Card>
      <Card>
        <Txt variant="heading">What happened together</Txt>
        <Segmented value={days} onChange={setDays} options={INSIGHT_WINDOWS} />
        {!result.checked ? (
          <Txt muted>Not available yet: a comparison needs at least {MIN_GROUP_DAYS} days on each side. So far {result.nights} night{result.nights === 1 ? '' : 's'} with sleep and {result.ratedDays} rated day{result.ratedDays === 1 ? '' : 's'} in this window.</Txt>
        ) : !result.items.length ? (
          <Txt muted>{result.checked} comparison{result.checked === 1 ? ' had' : 's had'} enough days, and none showed a clear difference.</Txt>
        ) : result.items.map((item) => (
          <View key={item.id} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 6 }}>
            <Text style={{ color: colors.foreground, fontWeight: '500' }}>{item.title}</Text>
            <Txt variant="small" muted>{item.text}</Txt>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              {[item.a, item.b].map((side) => (
                <View key={side.label} style={{ flex: 1 }}>
                  <Txt variant="small" muted>{side.label}</Txt>
                  <Text style={{ color: colors.foreground, fontWeight: '500' }}>{formatRecapValue(item.kind, side.value, side.days)}</Text>
                  <Txt variant="small" muted>{side.days} days</Txt>
                </View>
              ))}
            </View>
          </View>
        ))}
        <Txt variant="small" muted>{INSIGHT_NOTE}</Txt>
      </Card>
      <RecapReminder />
    </View>
  )
}
