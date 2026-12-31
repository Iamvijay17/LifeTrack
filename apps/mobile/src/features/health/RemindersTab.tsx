import { useState } from 'react'
import { Switch, Text, View } from 'react-native'
import { WATER_INTERVALS, healthReminders, healthRemindersProblem } from '@lifetrack/core/healthWellness'
import { useAction } from '../../hooks/useAction'
import { useSettings } from '../../hooks/useSettings'
import { useTheme } from '../../providers/ThemeProvider'
import { toastSaved } from '../smart/SmartToast'
import { ChipGroup, TimeField } from '../../ui/controls'
import { useUnsaved } from '../../ui/LeaveGuard'
import { Button, Card, Txt } from '../../ui'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ITEMS = [
  ['water', 'Water', 'Repeats through your active hours until you reach the water goal.'],
  ['winddown', 'Wind down', 'A reminder to start winding down.'],
  ['bedtime', 'Bedtime', 'When you want to be in bed.'],
  ['morning', 'Morning sleep log', 'Skipped once last night is logged.'],
  ['weighin', 'Weekly weigh-in', 'Skipped if that day already has a weight.'],
] as const

type Reminders = ReturnType<typeof healthReminders>
/** Health reminders. All off until switched on; quiet hours and the Health switch live in the notification settings. */
export function RemindersTab() {
  const { colors } = useTheme()
  const { settings, save } = useSettings()
  const [draft, setDraft] = useState<Reminders | null>(null)
  const r: Reminders = draft ?? healthReminders(settings)
  const [before, setBefore] = useState<Reminders | null>(null) // what the draft started from: only what differs from it is saved
  const set = (name: keyof Reminders, patch: object) => { if (!draft) setBefore(r); setDraft({ ...r, [name]: { ...r[name], ...patch } }) }
  const [submit, saving] = useAction(async () => {
    const problem = healthRemindersProblem(r)
    if (problem) throw new Error(problem)
    await save({ habit_prefs: { ...settings.habit_prefs, health_reminders: r } }, { ...settings, habit_prefs: { ...settings.habit_prefs, health_reminders: before ?? r } })
    setBefore(r)
    setDraft((d) => (d === r ? null : d)) // a change made meanwhile stays, to be saved next
    toastSaved('Reminders saved')
  })
  useUnsaved(!!draft)
  return (
    <Card>
      <Txt variant="heading">Health reminders</Txt>
      {ITEMS.map(([name, title, hint]) => (
        <View key={name} style={{ gap: 8, paddingVertical: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1 }}><Text style={{ color: colors.foreground, fontWeight: '500' }}>{title}</Text><Txt variant="small" muted>{hint}</Txt></View>
            <Switch accessibilityLabel={`${title} reminder`} value={r[name].on} onValueChange={(on) => set(name, { on })} />
          </View>
          {r[name].on && name === 'water' ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TimeField label="From" value={r.water.from} onChange={(from) => set('water', { from })} />
                <TimeField label="Until" value={r.water.to} onChange={(to) => set('water', { to })} />
              </View>
              <ChipGroup label="Every (minutes)" value={String(r.water.every)} options={WATER_INTERVALS.map((m: number) => ({ value: String(m), label: String(m) }))} onChange={(v) => set('water', { every: Number(v) })} />
            </View>
          ) : null}
          {r[name].on && name === 'weighin' ? <ChipGroup label="Day" value={String(r.weighin.weekday)} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))} onChange={(v) => set('weighin', { weekday: Number(v) })} /> : null}
          {r[name].on && name !== 'water' ? <View style={{ flexDirection: 'row' }}><TimeField label={`${title} time`} value={r[name].time} onChange={(time) => set(name, { time })} /></View> : null}
        </View>
      ))}
      <Txt variant="small" muted>Reminders arrive in LifeTrack’s notifications. With push on for this device they also arrive while LifeTrack is closed. Quiet hours are set with the other notification settings.</Txt>
      <Button title="Save reminders" loading={saving} disabled={!draft} onPress={() => submit()} />
    </Card>
  )
}
