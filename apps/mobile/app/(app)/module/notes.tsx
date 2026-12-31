import { useMemo, useRef, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { fmtDay } from '@lifetrack/utils'
import { filterNotes, noteCategories, notePreview, noteTags } from '@lifetrack/core/notes'
import { store } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useFormDay } from '../../../src/hooks/useFormDay'
import { useSettings } from '../../../src/hooks/useSettings'
import { useAction } from '../../../src/hooks/useAction'
import { useRemove } from '../../../src/hooks/useRemove'
import type { ScrollPage } from '../../../src/lib/toTop'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { NotesDashboard } from '../../../src/features/dashboards/NotesDashboard'
import { Journal } from '../../../src/features/notes/Journal'
import { NoteForm } from '../../../src/features/notes/NoteForm'
import { AsksBeforeLeaving } from '../../../src/ui/LeaveGuard'
import { Markdown } from '../../../src/ui/Markdown'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet, Sheet, afterSheetClose } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, Chip, DataGate, DateNav, EmptyState, Segmented, pullToRefresh } from '../../../src/ui/controls'
import { Button, Card, Field, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'

export default function NotesPage() {
  return <AsksBeforeLeaving><Notes /></AsksBeforeLeaving>
}

function Notes() {
  const { colors } = useTheme()
  const today = useToday()
  const [tab, setTab] = useState<'notes' | 'journal' | 'dashboard'>('notes')
  const [written, setWritten] = useState(false) // the journal has been open: from then on it is hidden, not taken away, so that its text stays
  if (tab === 'journal' && !written) setWritten(true)
  const page = useRef<ScrollPage>(null)
  const { settings } = useSettings()
  const [day, setDate, keepDay] = useFormDay(today)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [tag, setTag] = useState('')
  const [form, setForm] = useState<{ open: boolean; note: RowOf<'notes'> | null }>({ open: false, note: null })
  const [view, setView] = useState<RowOf<'notes'> | null>(null)
  const [menu, setMenu] = useState(false)
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('notes', 'goals', 'tasks')
  // The journal loads its own table, so a pull on its tab has to ask for that one.
  const [pulling, setPulling] = useState(false)
  const reloadJournal = async () => { setPulling(true); try { await store.refetch('journal_entries') } catch { /* the journal shows why */ } finally { setPulling(false) } }
  const categories = useMemo(() => noteCategories(data.notes), [data.notes])
  const tags = useMemo(() => noteTags(data.notes), [data.notes])
  const [limit, setLimit] = useState(40) // render in pages: a few thousand notes must not mount at once
  const list = useMemo((): RowOf<'notes'>[] => filterNotes(data.notes, { q, category, tag }), [data.notes, q, category, tag])
  const [patch] = useAction((id: string, p: Record<string, unknown>) => store.update('notes', id, p))
  const [del] = useRemove('notes')
  // Its form is at the top of the page, above the list the day is chosen from.
  const openDay = async (d: string) => { if (await setDate(d)) page.current?.scrollTo({ y: 0, animated: true }) }
  useOpenRecord<{ note: RowOf<'notes'>; journal: { id: string } }>({ loading, unconfirmed, error, refetch }, {
    note: { rows: data.notes, open: (n) => { setTab('notes'); setView(n) } },
    journal: (d) => { setTab('journal'); setDate(d ?? null) }, // an entry is written on its day, not in a sheet
  })
  // From a bar on the dashboard to the notes behind it.
  const showNotes = (f: { category?: string; tag?: string }) => { setQ(''); setCategory(f.category ?? ''); setTag(f.tag ?? ''); setTab('notes') }
  const goalName = (id: string | null) => data.goals.find((g) => g.id === id)?.title
  const taskName = (id: string | null) => data.tasks.find((t) => t.id === id)?.title
  const cur = view ? (data.notes.find((x) => x.id === view.id) ?? view) : null

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView ref={page} refreshControl={tab === 'journal' ? pullToRefresh(pulling, reloadJournal) : pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Notes & Journal" action={tab === 'notes' ? <Button title="＋ New" onPress={() => setForm({ open: true, note: null })} /> : undefined} />
        <Segmented value={tab} onChange={setTab} options={[{ value: 'notes', label: 'Notes' }, { value: 'journal', label: 'Journal' }, { value: 'dashboard', label: 'Dashboard' }]} />
        {written ? (
          <View style={{ gap: 14, display: tab === 'journal' ? 'flex' : 'none' }}>
            <DateNav date={day} today={today} onChange={setDate} />
            <Journal date={day} keepDay={keepDay} onOpen={openDay} />
          </View>
        ) : null}
        {tab === 'journal' ? null : tab === 'dashboard' ? (
          <DataGate loading={loading} error={error} onRetry={refetch}>
            <NotesDashboard notes={data.notes} today={today} settings={settings} onCategory={(category) => showNotes({ category })} onTag={(tag) => showNotes({ tag })} />
          </DataGate>
        ) : (
          <DataGate loading={loading} error={error} onRetry={refetch}>
            <Field label="Search notes" value={q} onChangeText={setQ} placeholder="Search…" autoCapitalize="none" returnKeyType="search" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <Chip label="All" selected={category === ''} onPress={() => setCategory('')} />
              {categories.map((c) => <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(category === c ? '' : c)} />)}
            </ScrollView>
            {tags.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {tags.map((t) => <Chip key={t} label={`#${t}`} selected={tag === t} onPress={() => setTag(tag === t ? '' : t)} />)}
              </ScrollView>
            ) : null}
            {data.notes.length === 0
              ? <EmptyState title="No notes yet" description="Capture ideas, meeting notes and things you learn. Add tags and attach notes to goals or tasks." action={{ label: 'Write your first note', onPress: () => setForm({ open: true, note: null }) }} />
              : list.length === 0 ? <Txt muted style={{ textAlign: 'center' }}>No notes match your search.</Txt>
              : list.slice(0, limit).map((n) => (
                <Card key={n.id} onPress={() => setView(n)}>
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{n.pinned ? '📌 ' : ''}{n.title || 'Untitled'}</Text>
                  <Text numberOfLines={3} style={{ color: colors.mutedForeground }}>{notePreview(n.body) || ' '}</Text>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    <Badge tone="primary">{n.category}</Badge>
                    {(n.tags ?? []).map((t: string) => <Badge key={t}>#{t}</Badge>)}
                  </View>
                  <Txt variant="small" muted>{fmtDay(n.updated_at.slice(0, 10), 'd MMM yyyy')}{goalName(n.goal_id) ? ` · Goal: ${goalName(n.goal_id)}` : ''}{taskName(n.task_id) ? ` · Task: ${taskName(n.task_id)}` : ''}</Txt>
                </Card>
              ))}
            {list.length > limit ? <Button title={`Show more (${list.length - limit})`} variant="ghost" onPress={() => setLimit(limit + 40)} /> : null}
          </DataGate>
        )}
      </ScrollView>

      <Sheet visible={!!cur} title={cur?.title || 'Untitled'} onClose={() => setView(null)} footer={cur ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button title="More…" variant="ghost" onPress={() => setMenu(true)} /></View>
          <View style={{ flex: 1 }}><Button title="Edit" onPress={() => { setView(null); afterSheetClose(() => setForm({ open: true, note: cur })) }} /></View>
        </View>) : undefined}>
        {cur ? (<>
          <Txt variant="small" muted>{cur.category} · updated {fmtDay(cur.updated_at.slice(0, 10), 'd MMM yyyy')}</Txt>
          <Markdown source={cur.body} />
          {(cur.tags?.length > 0 || goalName(cur.goal_id) || taskName(cur.task_id)) ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {(cur.tags ?? []).map((t: string) => <Badge key={t}>#{t}</Badge>)}
              {goalName(cur.goal_id) ? <Badge tone="success">Goal: {goalName(cur.goal_id)}</Badge> : null}
              {taskName(cur.task_id) ? <Badge tone="warning">Task: {taskName(cur.task_id)}</Badge> : null}
            </View>) : null}
        </>) : null}
        <ActionSheet visible={menu && !!cur} title={cur?.title || 'Untitled'} onClose={() => setMenu(false)} actions={cur ? [
          { label: cur.pinned ? 'Unpin' : 'Pin', onPress: () => patch(cur.id, { pinned: !cur.pinned }) },
          { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this note?', cur.title || 'Untitled note')) { setView(null); del(cur.id) } } },
        ] : []} />
      </Sheet>
      <NoteForm visible={form.open} note={form.note} goals={data.goals} tasks={data.tasks.filter((t) => t.status !== 'cancelled')} categories={categories} onClose={() => setForm({ open: false, note: null })} />
    </SafeAreaView>
  )
}
