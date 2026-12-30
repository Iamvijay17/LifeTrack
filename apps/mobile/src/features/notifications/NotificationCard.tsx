import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { arrivedMs, categoryLabel, isDismissed, isMissed, isSnoozed, isUnread, normalizePriority, priorityLabel } from '@lifetrack/core/notifications'
import { relTime } from '@lifetrack/core/dashboard'
import { useTheme } from '../../providers/ThemeProvider'
import { Badge } from '../../ui/controls'
import { PressableScale } from '../../ui/motion'
import { Card, Txt } from '../../ui'
import { targetOf, type Notice, type NotificationActions } from './actions'

export const PRIORITY_TONE = { low: 'neutral', normal: 'neutral', high: 'warning', urgent: 'danger' } as const
type Priority = keyof typeof PRIORITY_TONE

function Act({ label, name, onPress, danger }: { label: string; name: string; onPress: () => void; danger?: boolean }) {
  const { colors, radius } = useTheme()
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={name} onPress={onPress}
      style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' }}>
      <Text style={{ color: danger ? colors.danger : colors.foreground, fontSize: 14, fontWeight: '500' }}>{label}</Text>
    </PressableScale>
  )
}

/** One notification, the same in every view. Its state decides the buttons: snooze or dismiss what is in the inbox, bring back or delete the rest. */
export const NotificationCard = memo(function NotificationCard({ n, now, when, actions, onOpen, onSnooze, onDelete }: {
  n: Notice; now: number; when: (ms: number, nowMs?: number) => string; actions: NotificationActions
  onOpen: (n: Notice) => void; onSnooze: (n: Notice) => void; onDelete: (n: Notice) => void
}) {
  const { colors } = useTheme()
  const unread = isUnread(n, now)
  const snoozed = isSnoozed(n, now)
  const dismissed = isDismissed(n)
  const priority = normalizePriority(n.priority) as Priority
  const loud = priority === 'high' || priority === 'urgent'
  const time = snoozed ? `Returns ${when(Date.parse(n.snoozed_until!), now)}` : relTime(new Date(arrivedMs(n, now)).toISOString(), now)
  const missed = isMissed(n) ? `Missed · was due ${when(Date.parse(n.due_at!), now)}` : null
  const target = targetOf(n)
  return (
    <Card>
      {loud ? <View style={{ position: 'absolute', left: 0, top: 14, bottom: 14, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: colors[PRIORITY_TONE[priority] as 'warning' | 'danger'] }} /> : null}
      <Pressable accessibilityRole="button" onPress={() => onOpen(n)} accessibilityHint={target ? 'Opens the related screen' : unread ? 'Marks it as read' : undefined}
        accessibilityLabel={[unread ? 'Unread' : null, n.title, n.body, categoryLabel(n.kind), `${priorityLabel(priority)} priority`, dismissed ? 'Dismissed' : null, missed, time].filter(Boolean).join(', ')}
        style={{ gap: 6, minHeight: 44 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary }} /> : null}
          <Text numberOfLines={2} style={{ flex: 1, color: colors.foreground, fontWeight: unread ? '600' : '400', fontSize: 16 }}>{n.title}</Text>
        </View>
        {n.body ? <Text numberOfLines={3} style={{ color: colors.mutedForeground, fontSize: 14 }}>{n.body}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Badge>{categoryLabel(n.kind)}</Badge>
          <Badge tone={PRIORITY_TONE[priority]}>{`${priorityLabel(priority)} priority`}</Badge>
          {missed ? <Badge tone="warning">{missed}</Badge> : null}
          {dismissed ? <Badge>Dismissed</Badge> : null}
          <Txt variant="small" muted>{time}</Txt>
        </View>
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        {dismissed || snoozed ? <Act label={snoozed ? 'Bring back' : 'Restore'} name={`${snoozed ? 'Bring back' : 'Restore'} ${n.title}`} onPress={() => { actions.restore(n) }} /> : (<>
          <Act label="Snooze" name={`Snooze ${n.title}`} onPress={() => onSnooze(n)} />
          <Act label="Dismiss" name={`Dismiss ${n.title}`} onPress={() => { actions.dismiss(n) }} />
          <Act label={n.read_at ? 'Mark unread' : 'Mark read'} name={`Mark ${n.title} as ${n.read_at ? 'unread' : 'read'}`} onPress={() => { (n.read_at ? actions.unread : actions.read)(n) }} />
        </>)}
        {dismissed ? <Act label="Delete" danger name={`Delete ${n.title}`} onPress={() => { onDelete(n) }} /> : null}
      </View>
    </Card>
  )
})
