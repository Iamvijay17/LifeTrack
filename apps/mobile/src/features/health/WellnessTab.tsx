import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { sameValue } from '@lifetrack/core/formChanges'
import { CALENDAR_MEASURES, MOOD_TAGS, WELLNESS_FIELDS, energyConsistency, healthCalendar, keepTouched, moodBySleep, wellnessPayload, wellnessSeries, wellnessToForm } from '@lifetrack/core/healthWellness'
import { fmtDay } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useTable } from '../../data/useTable'
import { useAction } from '../../hooks/useAction'
import { useFormDay } from '../../hooks/useFormDay'
import { useTheme } from '../../providers/ThemeProvider'
import { toastSaved } from '../smart/SmartToast'
import { Heatmap } from '../../ui/Heatmap'
import { LineChart } from '../../ui/charts'
import { Chip, ChipGroup, DateNav, Segmented } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'
import { Facts } from './Facts'
import { Rating } from './SleepDetails'
import type { RowOf } from '../../data/rows'
import type { Settings } from '../../hooks/useSettings'
import type { WellnessForm, WellnessPoint } from '../../lib/coreTypes'

/** Mood, energy, stress, motivation and wellbeing: a quick check-in, trends, comparisons and a calendar. */
export function WellnessTab({ logs, today, settings }: { logs: RowOf<'health_logs'>[]; today: string; settings: Settings }) {
  const { colors } = useTheme()
  const [day, setDate, keepDay] = useFormDay(today)
  const log = logs.find((h) => h.log_date === day)
  const [form, setForm] = useState<WellnessForm>(() => wellnessToForm(log))
  const baseline = useRef(form)
  const shownDay = useRef(day)
  // A different day replaces the form; a change to this one (water added, another device) keeps what has been picked and not saved.
  useEffect(() => {
    const next: WellnessForm = wellnessToForm(log)
    const before = baseline.current
    const switched = shownDay.current !== day
    baseline.current = next
    shownDay.current = day
    setForm((f) => (switched ? next : (keepTouched(f, before, next) as WellnessForm)))
  }, [day, log?.id, log?.updated_at]) // eslint-disable-line react-hooks/exhaustive-deps -- the row itself is new on every load; these say whether it is another day or was changed
  // After every render: a save makes the form clean by moving the baseline, which is not state.
  useEffect(() => { keepDay(!sameValue(form, baseline.current)) })
  const [by, setBy] = useState<'week' | 'month'>('week')
  const [measure, setMeasure] = useState('mood')
  const { rows: sessions } = useTable('sleep_sessions')
  const [save, saving] = useAction(async () => {
    await api.saveHealth(day, wellnessPayload(form, log), wellnessPayload(wellnessToForm(log), log))
    if (shownDay.current === day) baseline.current = form
    toastSaved('Check-in saved')
  })
  const series: WellnessPoint[] = wellnessSeries(logs, { today, by, periods: 12, weekStartsOn: settings.week_starts_on })
  const consistency = energyConsistency(logs, { today })
  const bySleep = moodBySleep(logs)
  const calendar = healthCalendar(logs, sessions, measure, settings)
  const set = (key: string, value: string | string[]) => setForm((f) => ({ ...f, [key]: value }) as WellnessForm)
  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Txt variant="heading">Daily check-in</Txt>
        <DateNav date={day} today={today} onChange={setDate} />
        {WELLNESS_FIELDS.map((f) => <Rating key={f.key} label={f.label} hint={f.hint} value={form[f.key] as string} onChange={(v) => set(f.key, v)} />)}
        <Text style={{ color: colors.foreground, fontWeight: '500', marginTop: 8 }}>Tags</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
          {MOOD_TAGS.map((t: string) => <Chip key={t} label={t} selected={form.mood_tags.includes(t)} onPress={() => set('mood_tags', form.mood_tags.includes(t) ? form.mood_tags.filter((x: string) => x !== t) : [...form.mood_tags, t])} />)}
        </View>
        <Field label="Notes" value={form.notes} onChangeText={(t) => set('notes', t)} multiline maxLength={1000} style={{ minHeight: 64, textAlignVertical: 'top', paddingTop: 12 }} />
        <Button title="Save check-in" loading={saving} onPress={() => save()} />
      </Card>
      <Card>
        <Txt variant="heading">Trends (1–5)</Txt>
        <Segmented value={by} onChange={setBy} options={[{ value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }]} />
        {WELLNESS_FIELDS.map((f) => {
          const points = series.filter((r) => r[f.key] != null).map((r) => ({ label: r.label, value: r[f.key] as number }))
          return (
            <View key={f.key} style={{ marginTop: 8 }}>
              <Txt variant="small" muted>{f.label}</Txt>
              {points.length < 2 ? <Txt variant="small" muted>Not enough ratings yet.</Txt> : <LineChart data={points} height={110} summary={`${f.label}: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`} />}
            </View>
          )
        })}
        <Facts items={[['Energy, last 30 days', consistency.average == null ? null : `${consistency.average} / 5`], ['Energy consistency', consistency.label ?? `${consistency.days} of 5 rated days`]]} />
      </Card>
      <Card>
        <Txt variant="heading">Mood and energy by sleep length</Txt>
        {!bySleep.enough ? <Txt muted>Needs five days with both sleep and a mood or energy rating ({bySleep.days} so far).</Txt> : (
          <>
            {bySleep.bands.map((b) => <Txt key={b.label}>{b.label} · {b.days} day{b.days === 1 ? '' : 's'} · mood {b.mood ?? '—'} · energy {b.energy ?? '—'}</Txt>)}
            <Txt variant="small" muted>These show what happened together, not what caused what.</Txt>
          </>
        )}
      </Card>
      <Card>
        <Txt variant="heading">Health calendar</Txt>
        <ChipGroup label="Shows" value={measure} options={CALENDAR_MEASURES} onChange={setMeasure} />
        <Heatmap levels={calendar.levels} today={today} weekStartsOn={settings.week_starts_on} selected={day} onSelect={setDate} />
        <Txt variant="small" muted>{fmtDay(day, 'd MMM')}: {calendar.titles.get(day) ?? 'nothing logged'}</Txt>
      </Card>
    </View>
  )
}
