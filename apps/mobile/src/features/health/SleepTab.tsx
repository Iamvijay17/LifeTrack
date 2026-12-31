import { useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { sameValue, sleepEdit } from '@lifetrack/core/formChanges'
import { DEBT_NOTE, SESSION_KINDS, sessionLabel, sleepDebt, validateSession } from '@lifetrack/core/healthWellness'
import { compareText, fmtDay, fmtDuration, fmtTimeOfDay, sleepMinutes } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useTable } from '../../data/useTable'
import { useRemove } from '../../hooks/useRemove'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { LineChart } from '../../ui/charts'
import { confirm } from '../../ui/confirm'
import { ChipGroup, DateField, TimeField } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'
import { isImportedSession } from '@lifetrack/core/healthImport'
import { Facts } from './Facts'
import type { RowOf } from '../../data/rows'

const blank = (today: string) => ({ log_date: today, kind: 'nap', start_time: '', end_time: '', notes: '' })
const fieldsOf = (s: RowOf<'sleep_sessions'>) => ({ log_date: s.log_date, kind: s.kind, start_time: s.start_time.slice(0, 5), end_time: s.end_time.slice(0, 5), notes: s.notes ?? '' })

/** Sleep debt (an estimate) and every sleep besides the night's main one. */
export function SleepTab({ logs, today, goalMinutes }: { logs: RowOf<'health_logs'>[]; today: string; goalMinutes: number }) {
  const { colors } = useTheme()
  const { rows: sessions, loading, error } = useTable('sleep_sessions')
  const [editing, setEditing] = useState<RowOf<'sleep_sessions'> | 'new' | null>(null)
  const edited = editing === 'new' ? null : editing
  const [form, setForm] = useState(blank(today))
  const debt = sleepDebt(logs, sessions, { goalMinutes, today })
  const nights: { label: string; balance?: number }[] = debt.rows // a day with no sleep logged has no balance
  const duration = (m: number | null) => (m == null ? null : m === 0 ? 'None' : fmtDuration(m))
  const points = nights.flatMap((r) => (r.balance != null ? [{ label: r.label, value: r.balance }] : []))
  const open = (s: RowOf<'sleep_sessions'> | null) => {
    setForm(s ? fieldsOf(s) : blank(today))
    setEditing(s ?? 'new')
  }
  const [save, saving] = useSheetSave(!!editing, () => setEditing(null), async (newId) => {
    let row
    try { row = validateSession(form, { logs, sessions, id: edited?.id }) } catch (e) { Alert.alert('Check the sleep', (e as Error).message); return }
    await (edited ? api.saveEdit('sleep_sessions', sleepEdit(edited), row) : api.addRow('sleep_sessions', newId, row))
    return true
  })
  const [remove] = useRemove('sleep_sessions')
  const length = sleepMinutes(form.start_time, form.end_time)
  const set = (patch: Partial<ReturnType<typeof blank>>) => setForm((f) => ({ ...f, ...patch }))
  if (error) return <Card><Txt muted>{error.message}</Txt></Card>
  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Txt variant="heading">Sleep debt (estimate)</Txt>
        <Facts items={[['Short today', duration(debt.today)], [`Short over 7 days (${debt.weekNights} logged)`, duration(debt.week)], ['Running debt, 14 days', duration(debt.balance)], ['Goal met', debt.nights ? `${debt.metGoal} of ${debt.nights} days` : null]]} />
        {points.length >= 2 ? <LineChart data={points} unit=" min" summary={`Running sleep debt, latest ${points.at(-1)!.value} minutes`} /> : <Txt muted>Log two or more nights to see how the debt moves.</Txt>}
        <Txt variant="small" muted>{DEBT_NOTE}</Txt>
      </Card>
      <Card>
        <Txt variant="heading">Naps and other sleep</Txt>
        {sessions.length === 0 ? <Txt muted>{loading ? 'Loading…' : 'No naps logged.'}</Txt> : [...sessions].sort((a, b) => compareText(`${b.log_date}${b.start_time}`, `${a.log_date}${a.start_time}`)).slice(0, 30).map((s) => (
          <View key={s.id} style={{ paddingVertical: 8, gap: 6 }}>
            <Text style={{ color: colors.foreground, fontWeight: '500' }}>{fmtDay(s.log_date, 'EEE, d MMM')} · {sessionLabel(s.kind)}</Text>
            <Txt variant="small" muted>{fmtTimeOfDay(s.start_time)}–{fmtTimeOfDay(s.end_time)} · {fmtDuration(s.duration_minutes)}{isImportedSession(s) ? ' · Health Connect' : ''}{s.notes ? ` · ${s.notes}` : ''}</Txt>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Button title="Edit" variant="ghost" accessibilityLabel={`Edit ${sessionLabel(s.kind)} on ${fmtDay(s.log_date, 'd MMM')}`} onPress={() => open(s)} />
              <Button title="Delete" variant="ghost" accessibilityLabel={`Delete ${sessionLabel(s.kind)} on ${fmtDay(s.log_date, 'd MMM')}`} onPress={async () => { if (await confirm('Delete this sleep?')) remove(s.id) }} />
            </View>
          </View>
        ))}
        <Button title="Add sleep" onPress={() => open(null)} />
      </Card>
      <Sheet visible={!!editing} title={edited ? 'Edit sleep' : 'Add a nap or other sleep'} onClose={() => setEditing(null)} unsaved={!sameValue(form, edited ? fieldsOf(edited) : blank(form.log_date))} saving={saving} footer={<Button title="Save" loading={saving} onPress={save} />}>
        <Txt muted>The night’s main sleep stays in the daily log. Use the date this sleep ended.</Txt>
        <DateField label="Date" value={form.log_date} onChange={(log_date) => set({ log_date })} />
        <ChipGroup label="Type" value={form.kind} options={SESSION_KINDS} onChange={(kind) => set({ kind })} />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TimeField label="Fell asleep" value={form.start_time} onChange={(start_time) => set({ start_time })} />
          <TimeField label="Woke up" value={form.end_time} onChange={(end_time) => set({ end_time })} />
        </View>
        {length != null ? <Txt>Duration: {fmtDuration(length)}</Txt> : null}
        <Field label="Notes" value={form.notes} onChangeText={(notes) => set({ notes })} maxLength={500} />
      </Sheet>
    </View>
  )
}
