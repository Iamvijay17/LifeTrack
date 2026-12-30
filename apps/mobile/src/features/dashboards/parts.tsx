import { Pressable, View } from 'react-native'
import { DASHBOARD_RANGES } from '@lifetrack/core/moduleDashboards'
import { useTheme } from '../../providers/ThemeProvider'
import { useAccent } from '../../ui/accent'
import { Segmented } from '../../ui/controls'
import { Txt } from '../../ui'

/** The period a dashboard covers, in days. */
export const RangePicker = ({ days, onDays }: { days: number; onDays: (d: number) => void }) => (
  <Segmented value={String(days)} onChange={(v) => onDays(Number(v))} options={DASHBOARD_RANGES} />
)

/** "Mon 2, Tue 0": a series in words, for the chart's accessibility label. */
export const inWords = <K extends string>(title: string, rows: ({ label: string } & Record<K, number | null>)[], key: K) => `${title}: ${rows.filter((r) => r[key] != null).map((r) => `${r.label} ${r[key]}`).join(', ') || 'no data'}`

export type BarRow = { key?: string; name: string; text: string; parts: { value: number; soft?: boolean }[]; onPress?: () => void }

/** Named horizontal bars on one shared scale. `text` says the numbers in words. `max` fixes the scale (100 for percentages). */
export function BarList({ rows, max }: { rows: BarRow[]; max?: number }) {
  const { colors } = useTheme()
  const accent = useAccent()
  const top = max ?? Math.max(1, ...rows.map((r) => r.parts.reduce((a, p) => a + p.value, 0)))
  return (
    <View>
      {rows.map((r) => {
        const body = (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flex: 1 }}><Txt>{r.name}</Txt></View>
              <Txt variant="small" muted>{r.text}</Txt>
            </View>
            <View style={{ flexDirection: 'row', gap: 2, height: 6, borderRadius: 3, backgroundColor: colors.muted, overflow: 'hidden' }}>
              {r.parts.map((p, i) => p.value > 0 ? <View key={i} style={{ width: `${(p.value / top) * 100}%`, borderRadius: 3, backgroundColor: accent.from, opacity: p.soft ? 0.35 : 1 }} /> : null)}
            </View>
          </>
        )
        const style = { minHeight: 44, justifyContent: 'center' as const, gap: 6, paddingVertical: 4 }
        return r.onPress
          ? <Pressable key={r.key ?? r.name} accessibilityRole="button" accessibilityLabel={`${r.name}, ${r.text}`} onPress={r.onPress} style={style}>{body}</Pressable>
          : <View key={r.key ?? r.name} accessible accessibilityLabel={`${r.name}, ${r.text}`} style={style}>{body}</View>
      })}
    </View>
  )
}
