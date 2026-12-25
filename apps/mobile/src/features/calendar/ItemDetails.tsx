import type { ComponentProps, ReactNode } from 'react'
import { Linking, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { PRIORITY_META, alertLabel, categoryMeta } from '@lifetrack/core/calendar'
import { describeRule } from '@lifetrack/core/calendarRecurrence'
import { timeText } from '@lifetrack/core/calendarView'
import { RECURRENCES } from '@lifetrack/core/recurrence'
import { fmtDay } from '@lifetrack/utils'
import { api, store } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTables } from '../../hooks/useTables'
import { webLinkToRoute } from '../../lib/deepLinks'
import { MODULES } from '../../lib/modules'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { Badge } from '../../ui/controls'
import { Button, Txt } from '../../ui'
import { KIND_LABEL } from './DayList'
import { useScope } from './ScopeSheet'

type IconName = ComponentProps<typeof Ionicons>['name']
const LINKS: [string, string, string, string, (r: any) => string][] = [
  ['goal_id', 'goals', 'Goal', '/module/goals', (r) => r.title],
  ['topic_id', 'learning_topics', 'Topic', '/module/learning', (r) => `${r.group_name} · ${r.name}`],
  ['application_id', 'job_applications', 'Application', '/module/jobs', (r) => `${r.company} · ${r.job_title}`],
  ['routine_id', 'routines', 'Routine', '/module/fitness', (r) => r.name],
]

function Line({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  const { colors } = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <Ionicons name={icon} size={18} color={colors.mutedForeground} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}><Txt variant="small" muted>{label}</Txt>{children}</View>
    </View>
  )
}

/** The goal, topic, application or routine an event is about. Rendered only for linked events, so the others never load these tables. */
function LinkedRecord({ row, onNavigate }: { row: any; onNavigate: (route: string) => void }) {
  const { colors } = useTheme()
  const { data } = useTables('goals', 'learning_topics', 'job_applications', 'routines')
  const [col, table, label, route, name] = LINKS.find(([c]) => row[c])!
  const record = (data as Record<string, any[]>)[table].find((r) => r.id === row[col])
  return (
    <Line icon="link-outline" label="Linked to">
      {record ? <Text accessibilityRole="link" onPress={() => onNavigate(route)} style={{ color: colors.secondary, fontSize: 16 }}>{label}: {name(record)}</Text> : <Txt muted>{label} (no longer available)</Txt>}
    </Line>
  )
}

/** One item and what can be done with it. Tasks and events are edited, finished and deleted here; everything else opens the screen it belongs to. */
export function ItemDetails({ item, prefs, today, onClose, onEdit, onNavigate }: { item: any | null; prefs: any; today: string; onClose: () => void; onEdit: (i: any) => void; onNavigate: (route: string) => void }) {
  const { colors } = useTheme()
  const [askScope, scopeSheet] = useScope()
  const [toggle, toggling] = useSheetSave(item, onClose, async () => { await api.setTaskStatus(item.row, item.done ? 'pending' : 'done', today); return true })
  // The question is asked over this sheet, and the sheet closes only once the delete has gone through.
  const [remove, removing] = useSheetSave(item, onClose, async () => {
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
  const pr = (PRIORITY_META as Record<string, any>)[item.priority]
  const repeat = item.kind === 'event' && item.row.rrule ? describeRule(item.row.rrule, item.occurrenceDate ?? item.date, (d: string) => fmtDay(d, 'd MMM yyyy'))
    : item.kind === 'task' && item.recurring ? RECURRENCES.find((r) => r.value === item.row.recurrence)?.label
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
            ? <Text accessibilityRole="link" onPress={() => { Linking.openURL(item.location).catch(() => {}) }} style={{ color: colors.secondary, fontSize: 16 }}>{item.location}</Text>
            : <Txt>{item.location}</Txt>}
        </Line>
      ) : null}
      {item.alertMinutes?.length ? <Line icon="notifications-outline" label="Alerts"><Txt>{item.alertMinutes.map(alertLabel).join(', ')}</Txt></Line> : null}
      {item.kind === 'event' && LINKS.some(([c]) => item.row[c]) ? <LinkedRecord row={item.row} onNavigate={onNavigate} /> : null}
      {item.description ? <Line icon="document-text-outline" label="Notes"><Txt>{item.description}</Txt></Line> : null}
      {scopeSheet}
    </Sheet>
  )
}
