import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { categoryMeta, isLaneItem, itemsOnDate } from '@lifetrack/core/calendar'
import { dayLabel, isRelativeLabel, timeText } from '@lifetrack/core/calendarView'
import { fmtDay } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { CheckCircle, StrikeText } from '../../ui/motion'
import { Button, Card, Txt } from '../../ui'
import type { CalendarItem, CalendarPrefs } from '../../lib/coreTypes'

export const KIND_LABEL: Record<string, string> = { task: 'Task', event: 'Event', interview: 'Interview', reminder: 'Reminder', deadline: 'Deadline' }

function ItemRow({ item, prefs, onOpen, onToggle }: { item: CalendarItem; prefs: CalendarPrefs; onOpen: (i: CalendarItem) => void; onToggle: (i: CalendarItem) => unknown }) {
  const { colors } = useTheme()
  const when = timeText(item, prefs)
  const states = [item.overdue && 'overdue', item.done && 'done', item.recurring && 'repeats'].filter(Boolean)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56 }}>
      {item.completable
        ? <CheckCircle done={item.done} onPress={() => onToggle(item)} label={item.done ? `Mark ${item.title} as not done` : `Complete ${item.title}`} size={24} color={item.color} />
        : <View style={{ width: 44, alignItems: 'center' }}><View style={{ width: 4, height: 34, borderRadius: 2, backgroundColor: item.color, opacity: item.done ? 0.4 : 1 }} /></View>}
      <Pressable accessibilityRole="button" accessibilityLabel={[`${KIND_LABEL[item.kind]}: ${item.title}`, when, ...states].join(', ')} onPress={() => onOpen(item)} style={{ flex: 1, minHeight: 56, justifyContent: 'center', gap: 2 }}>
        <StrikeText done={item.done} numberOfLines={2} style={{ color: item.done ? colors.mutedForeground : colors.foreground, fontSize: 16 }}>{item.title}</StrikeText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: item.overdue ? colors.danger : colors.mutedForeground, fontSize: 13 }}>
            {item.overdue ? 'Overdue · ' : ''}{when} · {item.categoryLabel || categoryMeta(item.category).short}
          </Text>
          {item.recurring ? <Ionicons name="repeat" size={13} color={colors.mutedForeground} /> : null}
          {item.alertMinutes?.length ? <Ionicons name="notifications-outline" size={13} color={colors.mutedForeground} /> : null}
        </View>
      </Pressable>
    </View>
  )
}

/** Everything on one day: all-day items and tasks without a time first, then the rest in order. */
export function DayList({ date, items, today, prefs, onOpen, onToggle, onCreate }: { date: string; items: CalendarItem[]; today: string; prefs: CalendarPrefs; onOpen: (i: CalendarItem) => void; onToggle: (i: CalendarItem) => unknown; onCreate: () => void }) {
  const on: CalendarItem[] = itemsOnDate(items, date)
  const list = [...on.filter(isLaneItem), ...on.filter((i) => !isLaneItem(i))]
  const label = dayLabel(date, today)
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View accessible accessibilityRole="header" accessibilityLiveRegion="polite" style={{ flex: 1 }}>
          <Txt variant="heading">{label}</Txt>
          <Txt variant="small" muted>{isRelativeLabel(label) ? `${fmtDay(date, 'EEE, d MMM')} · ` : ''}{list.length === 0 ? 'nothing scheduled' : `${list.length} item${list.length === 1 ? '' : 's'}`}</Txt>
        </View>
        <Button title="Add" variant="ghost" accessibilityLabel={`Add to ${fmtDay(date, 'EEEE, d MMMM')}`} onPress={onCreate} />
      </View>
      {list.length === 0
        ? <Txt muted style={{ paddingVertical: 12 }}>A free day. Add an event or a task.</Txt>
        : list.map((i) => <ItemRow key={i.key} item={i} prefs={prefs} onOpen={onOpen} onToggle={onToggle} />)}
    </Card>
  )
}
