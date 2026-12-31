import { Pressable, Text, View } from 'react-native'
import { fmtClock } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { clockAt, mins } from './format'
import type { TimeDay } from '../../lib/coreTypes'

/**
 * The 24 hours of one day as a bar. Logged blocks wear their category colour; time nobody logged is an outlined, dashed gap, so it can never be
 * mistaken for a block; the rest of today is empty. `day` is a daySummary().
 */
export function TimelineBar({ day, tz, isToday, onEdit }: { day: TimeDay; tz: string; isToday: boolean; onEdit: (id: string) => void }) {
  const { colors, radius } = useTheme()
  const total = day.dayMinutes as number
  const pct = (m: number) => `${(m / total) * 100}%` as `${number}%`
  return (
    <View>
      <View accessibilityRole="summary" accessibilityLabel="24-hour timeline. Coloured blocks are logged time; dashed gaps are not logged." testID="time-timeline"
        style={{ height: 52, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted, overflow: 'hidden' }}>
        {day.segments.map((s, i) => {
          const pos = { position: 'absolute' as const, top: 0, bottom: 0, left: pct(s.startMin), width: pct(s.minutes) }
          if (s.kind === 'untracked') return <View key={i} testID="time-gap" importantForAccessibility="no" style={[pos, { borderLeftWidth: 1, borderRightWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface2 }]} />
          if (s.kind === 'upcoming') return null
          const label = `${s.label}, ${clockAt(day.date, s.startMin, tz)} to ${s.running ? 'now' : clockAt(day.date, s.endMin, tz)}, ${mins(s.minutes)}`
          return <Pressable key={`${s.id}-${i}`} testID="time-block" accessibilityRole="button" accessibilityLabel={`${label}. Edit`} onPress={() => onEdit(s.id)} style={[pos, { top: 4, bottom: 4, minWidth: 3, borderRadius: 6, backgroundColor: s.color }]} />
        })}
        {isToday && day.elapsed > 0 && day.elapsed < total ? <View importantForAccessibility="no" style={{ position: 'absolute', top: 0, bottom: 0, width: 2, left: pct(day.elapsed), backgroundColor: colors.foreground }} /> : null}
      </View>
      <View importantForAccessibility="no" style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        {[0, 6, 12, 18, 24].map((h) => <Text key={h} style={{ color: colors.mutedForeground, fontSize: 11 }}>{fmtClock(h * 60)}</Text>)}
      </View>
    </View>
  )
}
