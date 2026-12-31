import { Text, View } from 'react-native'
import { compareText, fmtDay } from '@lifetrack/utils'
import { JOURNAL_MOODS, journalCanSave, journalDirty, journalDraft } from '@lifetrack/core/notes'
import { api, store } from '../../data/client'
import { useAction } from '../../hooks/useAction'
import { useDraft } from '../../hooks/useDraft'
import { useKeepDay } from '../../hooks/useFormDay'
import { useTable } from '../../data/useTable'
import { useTheme } from '../../providers/ThemeProvider'
import { confirm } from '../../ui/confirm'
import { Chip, DataGate, EmptyState } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'

/** `keepDay`: from useFormDay, so that midnight does not take the text away. `onOpen`: shows the day of an earlier entry, which is cut off in the list. */
export function Journal({ date, keepDay, onOpen }: { date: string; keepDay?: (unsaved: boolean) => void; onOpen?: (date: string) => void }) {
  const { colors } = useTheme()
  const { rows, loading, error, refetch } = useTable('journal_entries')
  const entry = rows.find((r) => r.entry_date === date)
  const [form, setForm] = useDraft(date, `${entry?.id}|${entry?.updated_at}`, journalDraft(entry))
  const dirty = journalDirty(form, entry)
  useKeepDay(keepDay, dirty)
  const [save, pending] = useAction(() => api.saveJournal(date, journalDraft(entry), form))
  const [clear] = useAction(async () => { if (entry) await store.remove('journal_entries', entry.id) }, { errorTitle: 'Could not delete' })
  const past = [...rows].sort((a, b) => compareText(b.entry_date, a.entry_date)).filter((r) => r.entry_date !== date).slice(0, 8)
  return (
    // Nothing to write in before the entry is there: text typed into a form that only looks empty would replace it.
    <DataGate loading={loading} error={error} onRetry={refetch}>
      <Card>
        <Text style={{ color: colors.foreground, fontWeight: '600' }}>How was {fmtDay(date, 'EEEE')}?</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 }}>
          {JOURNAL_MOODS.map((m: { value: number; label: string }) => <Chip key={m.value} label={m.label} selected={form.mood === m.value} onPress={() => setForm((f) => ({ ...f, mood: f.mood === m.value ? null : m.value }))} />)}
        </View>
        <Field label="Reflection" value={form.content} onChangeText={(t) => setForm((f) => ({ ...f, content: t }))} placeholder="What happened? What did you learn?" multiline numberOfLines={6} style={{ minHeight: 140, textAlignVertical: 'top', paddingTop: 12 }} />
        <Field label="Wins" value={form.wins} onChangeText={(t) => setForm((f) => ({ ...f, wins: t }))} placeholder="Small or big — what went well?" multiline numberOfLines={2} style={{ minHeight: 64, textAlignVertical: 'top', paddingTop: 12 }} />
        <Txt variant="small" muted>{dirty ? 'Unsaved changes' : entry ? 'Saved' : ''}</Txt>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
          {entry ? <View style={{ flex: 1 }}><Button title="Delete" variant="ghost" onPress={async () => { if (await confirm('Delete this journal entry?', `The entry for ${fmtDay(date, 'EEE, d MMM')} is removed for good.`)) clear() }} /></View> : null}
          <View style={{ flex: 2 }}><Button title="Save entry" onPress={save} loading={pending} disabled={!journalCanSave(form, entry)} /></View>
        </View>
      </Card>
      <Txt variant="small" muted>RECENT ENTRIES</Txt>
      {past.length === 0 ? <EmptyState title="No other entries yet" description="Short daily notes build a useful record over time." /> : past.map((e) => (
        <Card key={e.id} onPress={onOpen && (() => onOpen(e.entry_date))}><Txt variant="small" muted>{fmtDay(e.entry_date, 'EEE, d MMM')}</Txt><Text numberOfLines={3} style={{ color: colors.foreground }}>{e.content || e.wins || '—'}</Text></Card>
      ))}
    </DataGate>
  )
}
