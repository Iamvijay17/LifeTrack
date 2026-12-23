import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { withAlpha } from '@lifetrack/design-tokens'
import { fmtDay } from '@lifetrack/utils'
import { TREND_WORD, VERDICT_WORD, changeText, formatThenNowValue } from '@lifetrack/core/thenNow'
import { useTheme } from '../../providers/ThemeProvider'
import { useAccent } from '../../ui/accent'
import { GroupedBarChart, LineChart } from '../../ui/charts'
import { Button, Card, Txt } from '../../ui'

/** A metric as `buildThenNow` returns it (the engine is plain JavaScript shared with the web app). */
export type Metric = any
export type Money = (paise: number) => string

export const rangeText = (from: string, to: string) => (from === to ? fmtDay(from, 'EEE d MMM yyyy') : `${fmtDay(from, 'd MMM yyyy')} – ${fmtDay(to, 'd MMM yyyy')}`)

/** The two periods in words: exact dates and a note when the current one is still running. */
export function describePeriods(result: any) {
  const { current, previous } = result.ranges
  return {
    names: result.names as [string, string],
    cur: result.future ? `${rangeText(current.from, current.to)} (not started)` : rangeText(current.from, current.upto),
    prev: previous.days ? rangeText(previous.from, previous.upto) : 'No earlier period',
    curDays: current.days as number,
    prevDays: previous.days as number,
    note: result.future
      ? 'This period has not started yet, so nothing is compared.'
      : result.partial
        ? `${result.names[0]} is still running: it is compared with the same ${current.days} ${current.days === 1 ? 'day' : 'days'} of the period before.`
        : '',
  }
}

type Tone = 'good' | 'bad' | 'muted'
/** "↑ +12% · Better": an arrow and a word as well as a colour, so the verdict never rests on colour alone. */
export function Change({ m, money }: { m: Metric; money: Money }) {
  const { colors } = useTheme()
  const c = changeText(m, money)
  const tone = c.tone as Tone
  const color = tone === 'good' ? colors.success : tone === 'bad' ? colors.danger : colors.mutedForeground
  const arrow = m.verdict === 'unavailable' || m.verdict === 'same' ? '–' : m.diff > 0 ? '↑' : '↓'
  return (
    <Text testID={`change-${m.key ?? 'row'}`} style={{ color, backgroundColor: withAlpha(color, 0.13), fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' }}>
      {arrow} {c.text}{m.verdict === 'unavailable' ? '' : ` · ${VERDICT_WORD[m.verdict as keyof typeof VERDICT_WORD]}`}
    </Text>
  )
}

const chartValue = (kind: string, v: number) => (kind === 'money' ? Math.round(v) / 100 : kind === 'minutes' ? Math.round((v / 60) * 10) / 10 : kind === 'rate' ? Math.round(v * 100) : Math.round(v * 10) / 10)
const chartUnit = (kind: string) => (kind === 'minutes' ? 'h' : kind === 'rate' ? '%' : '')

/** One metric as a tappable row; open, it charts Then vs Now and the last six months. */
export function MetricRow({ m, money, names, history, open, onToggle }: { m: Metric; money: Money; names: [string, string]; history: { label: string; v: number | null }[]; open: boolean; onToggle: () => void }) {
  const { colors } = useTheme()
  const accent = useAccent()
  const fmt = (v: number | null) => formatThenNowValue(m.kind, v, money)
  const unavailable = m.verdict === 'unavailable'
  const label = unavailable
    ? `${m.label}: not available. ${m.reason}`
    : `${m.label}: ${names[0]} ${fmt(m.cur)}, ${names[1]} ${fmt(m.prev)}, ${changeText(m, money).text}, ${VERDICT_WORD[m.verdict as keyof typeof VERDICT_WORD]}`
  const points = history.filter((h) => h.v != null).map((h) => ({ label: h.label, value: chartValue(m.kind, h.v as number) }))
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
      <Pressable testID={`metric-${m.key}`} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open, disabled: unavailable }} disabled={unavailable} onPress={onToggle} style={{ paddingVertical: 10, gap: 4, minHeight: 48 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: colors.foreground, flex: 1, fontWeight: '500' }}>{m.label}</Text>
          <Text style={{ color: unavailable ? colors.mutedForeground : colors.foreground, fontWeight: '700', fontSize: 16 }}>{fmt(m.cur)}</Text>
        </View>
        {unavailable ? (
          <Text testID={`reason-${m.key}`} style={{ color: colors.mutedForeground, fontSize: 12 }}>{m.reason || 'Not enough records to compare.'}</Text>
        ) : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.mutedForeground, fontSize: 12, flex: 1 }}>{names[1]}: {fmt(m.prev)}{m.good == null ? ' · neither direction is better' : ''}</Text>
            <Change m={m} money={money} />
          </View>
        )}
      </Pressable>
      {open && !unavailable ? (
        <View style={{ gap: 10, paddingBottom: 12 }}>
          <GroupedBarChart height={150} data={[{ label: m.label, values: [chartValue(m.kind, m.prev), chartValue(m.kind, m.cur)] }]} series={[{ name: names[1], color: colors.mutedForeground }, { name: names[0], color: accent.from }]} summary={`${m.label}: ${names[1]} ${fmt(m.prev)}, ${names[0]} ${fmt(m.cur)}.`} />
          {points.length > 1 ? (
            <>
              <Txt variant="small" muted>Last 6 months{chartUnit(m.kind) ? ` (${chartUnit(m.kind)})` : ''}. Months with no record are left out.</Txt>
              <LineChart height={140} data={points} unit={chartUnit(m.kind)} summary={`${m.label} over the last months: ${points.map((p) => `${p.label} ${p.value}${chartUnit(m.kind)}`).join(', ')}.`} />
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const BREAKDOWN: Record<string, { key: string; title: string; kind: string }> = {
  finance: { key: 'spending', title: 'Spending by category', kind: 'money' },
  learning: { key: 'study', title: 'Study time by topic', kind: 'minutes' },
  fitness: { key: 'workouts', title: 'Workouts by type', kind: 'count' },
  habits: { key: 'habits', title: 'Completion by habit', kind: 'rate' },
  time: { key: 'time', title: 'Time per tracked day by category', kind: 'minutes' },
}
export const breakdownKey = (group: string) => BREAKDOWN[group]?.key

function Breakdown({ group, rows, money, names }: { group: string; rows: any[]; money: Money; names: [string, string] }) {
  const { colors } = useTheme()
  const def = BREAKDOWN[group]
  const [all, setAll] = useState(false)
  if (!def || !rows?.length) return null
  if (!rows.some((r) => r.verdict !== 'unavailable')) return null
  const shown = all ? rows : rows.slice(0, 5)
  return (
    <View style={{ gap: 4, marginTop: 6 }} testID={`breakdown-${def.key}`}>
      <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: '600' }}>{def.title}</Text>
      {shown.map((r) => (
        <View key={r.label} accessible accessibilityLabel={`${r.label}: ${names[0]} ${formatThenNowValue(def.kind, r.cur, money)}, ${names[1]} ${formatThenNowValue(def.kind, r.prev, money)}, ${changeText({ ...r, kind: def.kind }, money).text}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 36 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, flex: 1 }}>{r.label}</Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{formatThenNowValue(def.kind, r.prev, money)} → {formatThenNowValue(def.kind, r.cur, money)}</Text>
          <Change m={{ ...r, kind: def.kind, key: undefined }} money={money} />
        </View>
      ))}
      {rows.length > 5 ? <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} style={{ minHeight: 40, justifyContent: 'center' }}><Text style={{ color: colors.primary, fontWeight: '600' }}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Text></Pressable> : null}
    </View>
  )
}

/** One module: its trend headline, its metrics, its category list and a way into the module. */
export function GroupCard({ group, money, names, history, breakdown, openKey, onToggle, onOpen }: { group: any; money: Money; names: [string, string]; history: any[]; breakdown?: any[]; openKey: string | null; onToggle: (key: string) => void; onOpen?: () => void }) {
  const { colors } = useTheme()
  const trend = group.trend as keyof typeof TREND_WORD
  const tone = trend === 'improving' ? colors.success : trend === 'declining' ? colors.danger : colors.mutedForeground
  return (
    <Card>
      <View testID={`group-${group.key}`} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 17, fontWeight: '700' }}>{group.label}</Text>
        <Text testID={`trend-${group.key}`} style={{ color: tone, fontWeight: '600', fontSize: 13 }}>
          {TREND_WORD[trend]}{trend === 'unavailable' ? '' : ` · ${group.better} better, ${group.worse} worse`}
        </Text>
      </View>
      {group.metrics.map((m: Metric) => (
        <MetricRow key={m.key} m={m} money={money} names={names} open={openKey === m.key} onToggle={() => onToggle(m.key)}
          history={history.map((h) => ({ label: fmtDay(`${h.month}-01`, 'MMM'), v: h.values[m.key] ?? null }))} />
      ))}
      {breakdown ? <Breakdown group={group.key} rows={breakdown} money={money} names={names} /> : null}
      {onOpen ? <Button title={`Open ${group.label}`} variant="ghost" onPress={onOpen} /> : null}
    </Card>
  )
}

export const chevron = <Ionicons name="chevron-forward" size={16} />
