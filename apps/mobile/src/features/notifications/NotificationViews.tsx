import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { CATEGORIES, categoryCounts, countUnread, filterNotifications, groupByDay, isDismissed, sortNotifications } from '@lifetrack/core/notifications'
import { useAction } from '../../hooks/useAction'
import { Chip, EmptyState, Segmented } from '../../ui/controls'
import { confirm } from '../../ui/confirm'
import { Button, Field, Txt } from '../../ui'
import type { Notice, NotificationActions } from './actions'
import { NotificationCard } from './NotificationCard'

interface ViewProps { rows: Notice[]; now: number; tz: string; when: (ms: number, nowMs?: number) => string; actions: NotificationActions; onOpen: (n: Notice) => void; onSnooze: (n: Notice) => void }
const PAGE = 30

function CategoryChips({ rows, filter, now, kind, onChange }: { rows: Notice[]; filter: object; now: number; kind: string; onChange: (k: string) => void }) {
  const counts = categoryCounts(rows, filter, now)
  const shown = CATEGORIES.filter((c) => counts[c.value] || c.value === kind)
  if (shown.length < 2 && kind === 'all') return null
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
      <Chip label="All categories" selected={kind === 'all'} onPress={() => onChange('all')} />
      {shown.map((c) => <Chip key={c.value} label={`${c.label} (${counts[c.value] ?? 0})`} selected={kind === c.value} onPress={() => onChange(c.value)} />)}
    </ScrollView>
  )
}

/** Cards under Today / Yesterday / …, a page at a time (a phone draws every card it is given). */
function Cards({ items, grouped, ...view }: { items: Notice[]; grouped: boolean } & Omit<ViewProps, 'rows'>) {
  const [limit, setLimit] = useState(PAGE)
  const [remove] = useAction(async (n: Notice) => { if (await confirm('Delete this notification?', `${n.title}\n\nIt is removed for good.`)) await view.actions.remove([n]) })
  const page = items.slice(0, limit)
  const groups: { key: string; label: string; items: Notice[] }[] = grouped ? groupByDay(page, { tz: view.tz, nowMs: view.now }) : [{ key: 'all', label: '', items: page }]
  return (<>
    {groups.map((g) => (
      <View key={g.key} style={{ gap: 10 }}>
        {g.label ? <View accessible accessibilityRole="header"><Txt variant="small" muted style={{ fontWeight: '600' }}>{g.label}</Txt></View> : null}
        {g.items.map((n) => <NotificationCard key={n.id} n={n} now={view.now} when={view.when} actions={view.actions} onOpen={view.onOpen} onSnooze={view.onSnooze} onDelete={remove} />)}
      </View>
    ))}
    {items.length > limit ? <Button title={`Show more (${items.length - limit})`} variant="ghost" onPress={() => setLimit(limit + PAGE)} /> : null}
  </>)
}

type Show = 'inbox' | 'unread' | 'snoozed'
/** What needs attention, and what is waiting to come back. */
export function InboxTab({ onCreateReminder, ...view }: ViewProps & { onCreateReminder: () => void }) {
  const { rows, now, actions } = view
  const [show, setShow] = useState<Show>('inbox')
  const [kind, setKind] = useState('all')
  const [readAll, readingAll] = useAction(() => actions.readAll())
  const [dismissRead, dismissing] = useAction((list: Notice[]) => actions.dismissAll(list))
  const unread = countUnread(rows, now)
  const read = filterNotifications(rows, { status: 'read' }, now)
  const snoozed = filterNotifications(rows, { status: 'snoozed' }, now)
  const matching = filterNotifications(rows, { status: show, kind }, now)
  // Snoozed: the one that comes back first is on top.
  const items = show === 'snoozed' ? [...matching].sort((a, b) => Date.parse(a.snoozed_until!) - Date.parse(b.snoozed_until!)) : sortNotifications(matching, 'newest', now)
  return (<>
    <Segmented value={show} onChange={(v) => { setShow(v); setKind('all') }} options={[{ value: 'inbox', label: 'All' }, { value: 'unread', label: unread ? `Unread (${unread})` : 'Unread' }, { value: 'snoozed', label: snoozed.length ? `Snoozed (${snoozed.length})` : 'Snoozed' }]} />
    {show !== 'snoozed' ? (
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button title="Mark all read" variant="ghost" disabled={!unread} loading={readingAll} onPress={() => readAll()} /></View>
        <View style={{ flex: 1 }}><Button title="Dismiss read" variant="ghost" disabled={!read.length} loading={dismissing} onPress={() => dismissRead(read)} /></View>
      </View>
    ) : null}
    <CategoryChips rows={rows} filter={{ status: show }} now={now} kind={kind} onChange={setKind} />
    {items.length ? <Cards key={`${show}|${kind}`} items={items} grouped={show !== 'snoozed'} {...view} />
      : kind !== 'all' ? <EmptyState title="Nothing matches" description="Try another category." action={{ label: 'Clear filters', onPress: () => setKind('all') }} />
      : show === 'snoozed' ? <EmptyState icon="time-outline" title="Nothing snoozed" description="Snooze a notification and it waits here until it comes back." />
      : show === 'unread' ? <EmptyState icon="checkmark-done-outline" title="You’re all caught up" description="Nothing unread." />
      : rows.length ? <EmptyState icon="checkmark-done-outline" title="Inbox zero" description="Everything has been dealt with. Dismissed notifications are kept in History." />
      : <EmptyState title="No notifications" description="Create a reminder and it will show up here when it is due." action={{ label: 'Set a reminder', onPress: onCreateReminder }} />}
  </>)
}

/** Everything that has not been deleted: read, unread, snoozed and dismissed. */
export function HistoryTab(view: ViewProps) {
  const { rows, now, actions } = view
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [remove, removing] = useAction(async (list: Notice[]) => {
    if (await confirm(`Delete ${list.length} dismissed notification${list.length === 1 ? '' : 's'}?`, 'They are removed for good. Anything still in your inbox is kept.')) await actions.remove(list)
  })
  if (!rows.length) return <EmptyState icon="time-outline" title="No history yet" description="Every notification you receive is kept here, so you can look back at what you were told and when." />
  const dismissed = rows.filter(isDismissed)
  const items = sortNotifications(filterNotifications(rows, { status: 'all', kind, query }, now), 'newest', now)
  return (<>
    <Field label="Search history" value={query} onChangeText={setQuery} placeholder="Title, text, category or priority" autoCorrect={false} returnKeyType="search" />
    <CategoryChips rows={rows} filter={{ status: 'all', query }} now={now} kind={kind} onChange={setKind} />
    <Txt variant="small" muted>{`${rows.length} notification${rows.length === 1 ? '' : 's'} · ${dismissed.length} dismissed`}</Txt>
    {items.length ? <Cards key={`${query}|${kind}`} items={items} grouped {...view} />
      : <EmptyState title="Nothing matches" description="Try a different search or category." action={{ label: 'Clear filters', onPress: () => { setQuery(''); setKind('all') } }} />}
    {dismissed.length ? <Button title="Delete dismissed" variant="ghost" loading={removing} onPress={() => { remove(dismissed) }} /> : null}
  </>)
}
