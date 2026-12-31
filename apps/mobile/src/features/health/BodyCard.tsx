import { useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { BMI_NOTE, bmiOf, bodyPrefsOf, bodyPrefsPatch, targetProgress, weightTrend } from '@lifetrack/core/healthTracking'
import { sameValue } from '@lifetrack/core/formChanges'
import { fmtDay } from '@lifetrack/utils'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useSettings, type Settings } from '../../hooks/useSettings'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { DateField, ProgressBar } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'

const fieldsOf = (settings: Settings) => { const p = bodyPrefsOf(settings); return { height_cm: String(p.heightCm ?? ''), target_weight_kg: String(p.targetKg ?? ''), target_date: p.targetDate ?? '' } }

/** Weight averages, BMI and progress to a target. One day's reading is noise, so the numbers shown are averages. */
export function BodyCard({ logs, latestKg, today }: { logs: RowOf<'health_logs'>[]; latestKg: number | null; today: string }) {
  const { colors } = useTheme()
  const { settings, save } = useSettings()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(() => fieldsOf(settings))
  const [from, setFrom] = useState(settings) // what the form was filled with: only what differs from it is saved
  const prefs = bodyPrefsOf(settings)
  const trend = weightTrend(logs, today, { days: 30, weekStartsOn: settings.week_starts_on })
  const bmi = bmiOf(latestKg, prefs.heightCm)
  const goal = targetProgress(logs, prefs, today)
  const [submit, saving] = useSheetSave(editing, () => setEditing(false), async () => {
    let habit_prefs
    try { habit_prefs = bodyPrefsPatch(from, form, latestKg) } catch (e) { Alert.alert('Check the values', (e as Error).message); return }
    await save({ habit_prefs }, from)
    return true
  })
  const open = () => { setFrom(settings); setForm(fieldsOf(settings)); setEditing(true) }
  const chain = useFieldChain(['height', 'target'])
  const kg = (n: number | null) => (n == null ? '—' : `${n.toFixed(1)} kg`)
  const facts: [string, string][] = [
    ['7-day average', kg(trend.weekAverage)],
    ['This month', kg(trend.monthAverage)],
    ['Change in 30 days', trend.change == null ? '—' : `${trend.change > 0 ? '+' : ''}${kg(trend.change)}`],
    ['BMI', bmi ? `${bmi.value} · ${bmi.category}` : '—'],
  ]
  return (
    <Card>
      <Txt variant="heading">Body and weight goal</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginVertical: 8 }}>
        {facts.map(([k, v]) => <View key={k} style={{ flexBasis: '45%', flexGrow: 1 }}><Txt variant="small" muted>{k}</Txt><Text style={{ color: colors.foreground, fontWeight: '500' }}>{v}</Text></View>)}
      </View>
      {goal ? (
        <View style={{ gap: 6, marginBottom: 8 }}>
          <Text style={{ color: colors.foreground, fontWeight: '500' }}>Target {goal.target} kg · {goal.reached ? 'reached' : `${goal.remaining} kg to go`}</Text>
          {goal.daysLeft != null ? <Txt variant="small" muted>{goal.daysLeft >= 0 ? `${goal.daysLeft} day${goal.daysLeft === 1 ? '' : 's'} left` : `${fmtDay(prefs.targetDate, 'd MMM yyyy')} has passed`}</Txt> : null}
          {goal.percent != null ? <ProgressBar value={goal.percent} label="Weight target progress" /> : null}
          <Txt variant="small" muted>{goal.percent != null ? `${goal.percent}% of the way from ${goal.start} kg. ` : ''}Based on your latest weigh-in; daily readings move with water and food.</Txt>
        </View>
      ) : prefs.targetKg != null ? <Txt variant="small" muted>Log your weight to see progress to the target.</Txt> : null}
      <Txt variant="small" muted>{bmi ? BMI_NOTE : 'Add your height and a weight to see BMI.'}</Txt>
      <Button title={prefs.heightCm || prefs.targetKg ? 'Edit height and target' : 'Set height and target'} variant="ghost" onPress={open} />
      <Sheet visible={editing} title="Height and weight target" onClose={() => setEditing(false)} unsaved={!sameValue(form, fieldsOf(from))} saving={saving} footer={<Button title="Save" loading={saving} onPress={submit} />}>
        <Txt muted>All optional. Leave a field empty to clear it.</Txt>
        <Field label="Height (cm)" {...chain('height')} value={form.height_cm} onChangeText={(height_cm) => setForm((f) => ({ ...f, height_cm }))} keyboardType="decimal-pad" />
        <Field label="Target weight (kg)" {...chain('target')} value={form.target_weight_kg} onChangeText={(target_weight_kg) => setForm((f) => ({ ...f, target_weight_kg }))} keyboardType="decimal-pad" />
        <DateField label="Target date" value={form.target_date} onChange={(target_date) => setForm((f) => ({ ...f, target_date }))} clearable />
      </Sheet>
    </Card>
  )
}
