import { useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { BUCKET_NOTE, HEALTH_RANGES, bucketOf, healthRange, healthSeries, qualitySummary, rangeSummary } from '@lifetrack/core/healthTracking'
import { SLEEP_QUALITY_LABELS, fmtDay, fmtDuration } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { BarChart, LineChart } from '../../ui/charts'
import { Chip, DateField } from '../../ui/controls'
import { Card, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'
import type { HealthMetric, HealthPoint, HealthRange } from '../../lib/coreTypes'

type Props = { logs: RowOf<'health_logs'>[]; workouts: RowOf<'workouts'>[]; today: string; weekStartsOn: number; waterGoal: number; stepsGoal: number; sleepGoal: number; facts: [string, string | null][] }

/** Sleep, quality, water, steps, energy and weight over a chosen range. */
export function Trends({ logs, workouts, today, weekStartsOn, waterGoal, stepsGoal, sleepGoal, facts }: Props) {
  const { colors } = useTheme()
  const [key, setKey] = useState('7d')
  const [custom, setCustom] = useState<{ from: string; to: string }>(() => healthRange('30d', today))
  const range: { from: string; to: string; days: number } = useMemo(() => healthRange(key, today, custom), [key, today, custom])
  const rows = useMemo(() => healthSeries(logs, { ...range, workouts, weekStartsOn }) as HealthPoint[], [logs, workouts, weekStartsOn, range])
  const summary = useMemo(() => rangeSummary(logs, { ...range, workouts, goalMinutes: sleepGoal }) as unknown as HealthRange, [logs, workouts, range, sleepGoal])
  const quality = useMemo(() => qualitySummary(logs.filter((h) => h.log_date >= range.from && h.log_date <= range.to)), [logs, range])
  const bucket = bucketOf(range.days)
  const span = key === 'custom' ? `${fmtDay(range.from, 'd MMM yyyy')} – ${fmtDay(range.to, 'd MMM yyyy')}` : `last ${HEALTH_RANGES.find((r) => r.value === key)!.label}`
  const bars = (metric: HealthMetric) => rows.map((r) => ({ label: r.label, value: r[metric] }))
  const points = (metric: HealthMetric) => rows.filter((r) => r[metric] != null).map((r) => ({ label: r.label, value: r[metric]! }))
  const spoken = (name: string, metric: HealthMetric, unit: string) => {
    const p = points(metric)
    if (!p.length) return `${name}: no data`
    const avg = summary[metric].average
    return p.length <= 12 ? `${name}, ${span}: ${p.map((x) => `${x.label} ${x.value}${unit}`).join(', ')}` : `${name}, ${span}: average ${avg}${unit}, latest ${p.at(-1)!.value}${unit}`
  }
  const line = (title: string, metric: HealthMetric, unit: string, empty: string, color: string) => (
    <Card><Txt variant="heading">{title}</Txt>
      {points(metric).length < 2 ? <Txt muted>{empty}</Txt> : <LineChart data={points(metric)} unit={unit} color={color} summary={spoken(title, metric, unit)} />}</Card>
  )
  return (
    <View style={{ gap: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityLabel="Chart range">
        {HEALTH_RANGES.map((r) => <Chip key={r.value} label={r.label} selected={r.value === key} onPress={() => setKey(r.value)} />)}
      </ScrollView>
      {key === 'custom' ? (
        <View style={{ gap: 8 }}>
          <DateField label="From" value={custom.from} onChange={(from) => setCustom((c) => ({ ...c, from }))} />
          <DateField label="To" value={custom.to} onChange={(to) => setCustom((c) => ({ ...c, to }))} />
        </View>
      ) : null}
      {bucket !== 'day' ? <Txt variant="small" muted>Charts show the {BUCKET_NOTE[bucket]}.</Txt> : null}
      <Card><Txt variant="heading">Sleep — {span} (hours)</Txt>
        <BarChart data={bars('sleep')} unit="h" refLine={sleepGoal / 60} maxValue={12} color={colors.secondary} summary={`${spoken('Hours of sleep', 'sleep', ' hours')}. Goal ${sleepGoal / 60} hours.`} />
        {summary.sleep.average != null ? <Txt variant="small" muted>Average {fmtDuration(summary.sleep.average * 60)} over {summary.sleep.days} night{summary.sleep.days === 1 ? '' : 's'}, goal met on {summary.nightsMetGoal}.</Txt> : null}
        <Txt variant="small" muted>Regularity, last 14 logged days</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 }}>
          {facts.filter(([, v]) => v).map(([k, v]) => (
            <View key={k} style={{ flexBasis: '45%', flexGrow: 1 }}><Txt variant="small" muted>{k}</Txt><Text style={{ color: colors.foreground, fontWeight: '500' }}>{v}</Text></View>
          ))}
        </View>
      </Card>
      <Card><Txt variant="heading">Sleep quality (1–5)</Txt>
        {points('quality').length < 2 ? <Txt muted>Rate your sleep on two or more days to see a trend.</Txt> : <LineChart data={points('quality')} color={colors.secondary} summary={spoken('Sleep quality out of 5', 'quality', '')} />}
        {quality.rated > 0 && !quality.enough ? <Txt variant="small" muted>Rate a few more nights to compare quality with sleep length and energy ({quality.rated} of 5 so far).</Txt> : null}
        {quality.enough ? quality.byQuality.map((g) => (
          <View key={g.quality} style={{ paddingVertical: 4 }}>
            <Text style={{ color: colors.foreground }}>{SLEEP_QUALITY_LABELS[g.quality - 1]} · {g.nights} night{g.nights === 1 ? '' : 's'}</Text>
            <Txt variant="small" muted>Avg sleep {g.avgMinutes == null ? '—' : fmtDuration(g.avgMinutes)} · avg energy {g.avgEnergy == null ? '—' : `${g.avgEnergy} / 5`}</Txt>
          </View>
        )) : null}
        {quality.enough ? <Txt variant="small" muted>These show what happened together, not what caused what.</Txt> : null}
      </Card>
      <Card><Txt variant="heading">Water (ml)</Txt>
        <BarChart data={bars('water')} refLine={waterGoal || undefined} color={colors.success} summary={spoken('Water in ml', 'water', '')} /></Card>
      <Card><Txt variant="heading">Steps</Txt>
        <BarChart data={bars('steps')} refLine={stepsGoal || undefined} color={colors.secondary} summary={spoken('Steps including cardio estimate', 'steps', '')} /></Card>
      {line('Energy (1–5)', 'energy', '', 'Rate your energy on two or more days.', colors.success)}
      {line('Weight trend (kg)', 'weight', ' kg', 'Log weight on two or more days.', colors.secondary)}
    </View>
  )
}
