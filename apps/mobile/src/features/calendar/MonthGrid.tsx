import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { itemsOnDate } from '@lifetrack/core/calendar'
import { fmtDay } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { useAccent } from '../../ui/accent'
import type { CalendarItem } from '../../lib/coreTypes'

const DOTS = 3
const count = (n: number) => (n === 0 ? 'nothing scheduled' : `${n} item${n === 1 ? '' : 's'}`)

/** One month of whole weeks. Each day shows up to three coloured dots; `days` comes from viewRange(), so the week starts where the user chose. */
export const MonthGrid = memo(function MonthGrid({ days, month, items, today, selected, onSelect }: { days: string[]; month: string; items: CalendarItem[]; today: string; selected: string; onSelect: (d: string) => void }) {
  const { colors } = useTheme()
  const accent = useAccent()
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7))
  return (
    <View style={{ gap: 2 }}>
      {/* Every day already says its weekday aloud. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', paddingBottom: 4 }}>
        {weeks[0].map((d) => <Text key={d} style={{ flex: 1, textAlign: 'center', color: colors.mutedForeground, fontSize: 12, fontWeight: '600' }}>{fmtDay(d, 'EEE')}</Text>)}
      </View>
      {weeks.map((week) => (
        <View key={week[0]} style={{ flexDirection: 'row' }}>
          {week.map((d) => {
            const list: CalendarItem[] = itemsOnDate(items, d)
            const on = d === selected
            const isToday = d === today
            return (
              <Pressable key={d} testID={`day-${d}`} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onSelect(d)}
                accessibilityLabel={`${fmtDay(d, 'EEEE, d MMMM yyyy')}${isToday ? ', today' : ''}, ${count(list.length)}`}
                style={{ flex: 1, minHeight: 50, alignItems: 'center', paddingTop: 3, gap: 3, opacity: d.startsWith(month) ? 1 : 0.45 }}>
                <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.primarySolid : 'transparent', borderWidth: isToday && !on ? 1.5 : 0, borderColor: accent.from }}>
                  <Text maxFontSizeMultiplier={1.4} style={{ color: on ? colors.primaryForeground : isToday ? accent.text : colors.foreground, fontSize: 15, fontWeight: on || isToday ? '700' : '400' }}>{Number(d.slice(8))}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 10 }}>
                  {list.slice(0, DOTS).map((i) => <View key={i.key} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i.color, opacity: i.done ? 0.4 : 1 }} />)}
                  {list.length > DOTS ? <Text maxFontSizeMultiplier={1.2} style={{ color: colors.mutedForeground, fontSize: 9, lineHeight: 10, fontWeight: '600' }}>+{list.length - DOTS}</Text> : null}
                </View>
              </Pressable>
            )
          })}
        </View>
      ))}
    </View>
  )
})
