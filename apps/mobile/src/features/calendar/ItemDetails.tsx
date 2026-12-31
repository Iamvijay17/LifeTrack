import type { ComponentProps, ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { PRIORITY_META, alertLabel, categoryMeta } from '@lifetrack/core/calendar'
import { describeRule } from '@lifetrack/core/calendarRecurrence'
import { timeText } from '@lifetrack/core/calendarView'
import { recurrenceLabel } from '@lifetrack/core/recurrence'
import { fmtDay } from '@lifetrack/utils'
import { api, store } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTables } from '../../hooks/useTables'
import { webLinkToRoute } from '../../lib/deepLinks'
import { MODULES } from '../../lib/modules'
import { openLink } from '../../lib/openLink'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { Badge } from '../../ui/controls'
import { Button, Txt } from '../../ui'
import { useCompleteTask } from '../planner/taskActions'
import { KIND_LABEL } from './DayList'
import { useScope } from './ScopeSheet'
import type { CalendarItem, CalendarPrefs } from '../../lib/coreTypes'
import type { RowOf } from '../../data/rows'

type IconName = ComponentProps<typeof Ionicons>['name']
interface LinkedTo { id: string | null; label: string; route: string; name: string | undefined }

function Line({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  const { colors } = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <Ionicons name={icon} size={18} color={colors.mutedForeground} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}><Txt variant="small" muted>{label}</Txt>{children}</View>
    </View>
  )
}

function Link({ title, onPress }: { title: string; onPress: () => void }) {
  const { colors } = useTheme()
  return <Pressable accessibilityRole="link" onPress={onPress} hitSlop={{ top: 10, bottom: 14 }}><Text style={{ color: colors.secondary, fontSize: 16 }}>{title}</Text></Pressable>
}

/** The goal, topic, application or routine an event is about. Rendered only for linked events, so the others never load these tables. */
function LinkedRecord({ row, onNavigate }: { row: RowOf<'calendar_events'>; onNavigate: (route: string) => void }) {
  const { data } = useTables('goals', 'learning_topics', 'job_applications', 'routines')
  const byId = <T extends { id: string }>(rows: T[], id: string | null) => rows.find((r) => r.id === id)
  const goal = byId(data.goals, row.goal_id), topic = byId(data.learning_topics, row.topic_id), app = byId(data.job_applications, row.application_id), routine = byId(data.routines, row.routine_id)
  const links: LinkedTo[] = [
    { id: row.goal_id, label: 'Goal', route: '/module/goals', name: goal?.title },
    { id: row.topic_id, label: 'Topic', route: '/module/learning', name: topic && `${topic.group_name} · ${topic.name}` },
    { id: row.application_id, label: 'Application', route: '/module/jobs', name: app && `${app.company} · ${app.job_title}` },
    { id: row.routine_id, label: 'Routine', route: '/module/fitness', name: routine?.name },
  ]
  const { label, route, name } = links.find((l) => l.id)!
  return (
    <Line icon="link-outline" label="Linked to">
      {name != null ? <Link title={`${label}: ${name}`} onPress={() => onNavigate(route)} /> : <Txt muted>{label} (no longer available)</Txt>}
    </Line>
  )
}

/** One item and what can be done with it. Tasks and events are edited, finished and deleted here; everything else opens the screen it belongs to. */
export function ItemDetails({ item, prefs, today, onClose, onEdit, onNavigate }: { item: CalendarItem | null; prefs: CalendarPrefs; today: string; onClose: () => void; onEdit: (i: CalendarItem) => void; onNavigate: (route: string) => void }) {
  const [askScope, scopeSheet] = useScope()
  const [complete] = useCompleteTask(today)
  const [toggle, toggling] = useSheetSave(item, onClose, async () => {
    if (item?.kind !== 'task') return
    if (!item.done) return complete(item.row)
    await api.setTaskStatus(item.row, 'pending', today)
    return true
  })
  // The question is asked over this sheet, and the sheet closes only once the delete has gone through.
  const [remove, removing] = useSheetSave(item, onClose, async () => {
    if (!item) return
    if (item.kind === 'event' && item.row.rrule) {
      const scope = await askScope('delete')
      if (!scope) return
      await api.deleteCalendarEvent(item.row, { scope, occurrenceDate: item.occurrenceDate })
    } else {
      if (!(await confirm(`Delete “${item.title}”?`, item.kind === 'task' ? 'The task is removed from the Planner too.' : 'This cannot be undone.'))) return
      if (item.kind === 'event') await api.deleteCalendarEvent(item.row, { scope: 'all' })
      else await store.remove('tasks', item.id)
    }
    return true
  }, { errorTitle: 'Could not delete' })
  if (!item) return <Sheet visible={false} title="" onClose={onClose}>{null}</Sheet>
  const busy = toggling || removing
  const pr = item.priority && PRIORITY_META[item.priority]
  const repeat = item.kind === 'event' && item.row.rrule ? describeRule(item.row.rrule, item.occurrenceDate ?? item.date, (d: string) => fmtDay(d, 'd MMM yyyy'))
    : item.kind === 'task' && item.recurring ? recurrenceLabel(item.row.recurrence)
    : item.kind === 'reminder' && item.recurring ? `Repeats ${item.row.repeat}` : null
  const route = item.href ? webLinkToRoute(item.href) : null
  const zone = item.kind === 'event' && item.row.timezone && item.row.timezone !== prefs.timezone ? item.row.timezone : null
  return (
    <Sheet visible title={item.title} onClose={onClose}
      footer={(
        <View style={{ gap: 8 }}>
          {item.completable ? <Button title={item.done ? 'Mark as not done' : 'Mark as done'} variant="ghost" loading={toggling} disabled={busy} onPress={() => { toggle() }} /> : null}
          {item.editable ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Button title="Delete" variant="danger" loading={removing} disabled={busy} onPress={() => { remove() }} /></View>
              <View style={{ flex: 1 }}><Button title="Edit" disabled={busy} onPress={() => onEdit(item)} /></View>
            </View>
          ) : route ? <Button title={`Open ${MODULES.find((m) => m.href === route.split('?')[0])?.title ?? 'its screen'}`} onPress={() => onNavigate(route)} /> : null}
        </View>
      )}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Badge>{KIND_LABEL[item.kind]}</Badge>
        <Badge>{item.categoryLabel || categoryMeta(item.category).label}</Badge>
        {item.done ? <Badge tone="success">Done</Badge> : null}
        {item.overdue ? <Badge tone="danger">Overdue</Badge> : null}
        {item.modified ? <Badge>Edited</Badge> : null}
        {pr ? <Badge tone={item.priority === 'urgent' || item.priority === 'high' ? 'warning' : 'neutral'}>{pr.label}</Badge> : null}
      </View>
      <Line icon="calendar-outline" label="When">
        <Txt>{fmtDay(item.date, 'EEEE, d MMMM yyyy')}{item.endDate !== item.date ? ` – ${fmtDay(item.endDate, 'EEEE, d MMMM yyyy')}` : ''}</Txt>
        <Txt variant="small" muted>{timeText(item, prefs)}{zone ? ` (${zone} time)` : ''}</Txt>
      </Line>
      {repeat ? <Line icon="repeat" label="Repeats"><Txt>{repeat}</Txt></Line> : null}
      {item.location ? (
        <Line icon="location-outline" label="Where">
          {/^https?:\/\/\S+$/i.test(item.location)
            ? <Link title={item.location} onPress={() => openLink(item.location)} />
            : <Txt>{item.location}</Txt>}
        </Line>
      ) : null}
      {item.alertMinutes?.length ? <Line icon="notifications-outline" label="Alerts"><Txt>{item.alertMinutes.map(alertLabel).join(', ')}</Txt></Line> : null}
      {item.kind === 'event' && (item.row.goal_id || item.row.topic_id || item.row.application_id || item.row.routine_id) ? <LinkedRecord row={item.row} onNavigate={onNavigate} /> : null}
      {item.description ? <Line icon="document-text-outline" label="Notes"><Txt>{item.description}</Txt></Line> : null}
      {scopeSheet}
    </Sheet>
  )
}
