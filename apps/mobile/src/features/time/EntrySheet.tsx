import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { formBaseline, sameValue } from '@lifetrack/core/formChanges'
import { localParts, timesFromForm } from '@lifetrack/core/timeAudit'
import { timeStrInTz, fmtTimeOfDay } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { DateField, SelectField, TimeField } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import { columnsOf, fieldValue, mins } from './format'
import type { RowOf } from '../../data/rows'

type Clash = { message: string; fit: { start_at: string; end_at: string } | null; form: Form }
/** What saveTimeEntry fails with; the last two only when the time is taken. */
type Failure = Partial<{ name: string; code: string; message: string; overlaps: object[]; fit: Clash['fit'] }>
type Form = { date: string; startTime: string; endTime: string; category: string; note: string }

/**
 * Add or edit a block of time. A clash with another entry is explained in place; when part of the block is free the person can choose to
 * shorten it to that time. Nothing else is ever changed behind their back. `range` prefills a gap from the day list.
 */
export function EntrySheet({ visible, entry, range, date, options, tz, onClose }: { visible: boolean; entry: RowOf<'time_entries'> | null; range: { start_at: string; end_at: string } | null; date: string; options: { value: string; label: string }[]; tz: string; onClose: () => void }) {
  const { colors } = useTheme()
  const running = !!entry && !entry.end_at
  const [form, setForm] = useState<Form>({ date, startTime: '09:00', endTime: '10:00', category: 'work', note: '' })
  const [clash, setClash] = useState<Clash | null>(null)
  const [problem, setProblem] = useState('')
  const [opened, setOpened] = useState<{ entry: RowOf<'time_entries'> | null; form: Form }>({ entry: null, form }) // the entry and the fields as they were when the sheet was filled
  useEffect(() => {
    if (!visible) return
    setClash(null)
    setProblem('')
    const fill = (filled: Form) => { setForm(filled); setOpened({ entry, form: filled }) }
    if (entry) {
      const p = localParts(entry, tz)
      fill({ date: p.date, startTime: p.startTime, endTime: p.endTime || '', category: fieldValue(entry), note: entry.note ?? '' })
    } else if (range) {
      const p = localParts(range, tz)
      fill({ date: p.date, startTime: p.startTime, endTime: p.endTime, category: 'work', note: '' })
    } else {
      const end = Math.floor(Date.now() / 300_000) * 300_000
      const todayHere = localParts({ start_at: new Date(end).toISOString() }, tz).date === date
      fill(todayHere ? { date: localParts({ start_at: new Date(end - 3_600_000).toISOString() }, tz).date, startTime: timeStrInTz(end - 3_600_000, tz), endTime: timeStrInTz(end, tz), category: 'work', note: '' } : { date, startTime: '09:00', endTime: '10:00', category: 'work', note: '' })
    }
  }, [visible, entry?.id, range?.start_at, date]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const set = (k: keyof Form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  // Asked of the times that would be saved: an untouched block under a minute long shows the same start and end but does not cross midnight.
  const shown = running ? null : timesFromForm(entry ?? range, form, tz)
  const span = shown ? localParts(shown, tz) : null
  const crosses = !!span && span.endDate !== span.date

  const [save, pending] = useSheetSave(visible, onClose, async (_newId, still, f: Form, fit: boolean = false) => {
    const from = opened.entry
    const toRow = (x: Form) => {
      const times = timesFromForm(from ?? range, x, tz)
      return times && { ...columnsOf(x.category), note: x.note, start_at: times.start_at as string, ...(running ? {} : { end_at: times.end_at as string }) }
    }
    const row = toRow(f)
    if (!row) { setProblem('Check the date and the times.'); return }
    const before = from && formBaseline(from, () => toRow(opened.form))
    try { await api.saveTimeEntry(entry ?? null, row, { fit, tz, nowMs: Date.now(), before }) }
    catch (error) {
      const e = error as Failure
      if (!still()) throw error // closed meanwhile: said here, nobody would see it
      if (e?.code === '23P01' && e.overlaps) { setClash({ message: e.message ?? '', fit: e.fit ?? null, form: f }); return }
      if (e?.name === 'AppError' && !e.code) { setProblem(e.message ?? ''); return }
      throw error
    }
    return true
  })
  return (
    <Sheet visible={visible} title={entry ? 'Edit time' : 'Add time'} onClose={onClose} unsaved={!sameValue(form, opened.form)} saving={pending} footer={<Button title={entry ? 'Save changes' : 'Log time'} onPress={() => { setClash(null); setProblem(''); save(form) }} loading={pending} />}>
      <SelectField label="Category" value={form.category} options={options} onChange={set('category')} />
      <DateField label="Date the block starts" value={form.date} onChange={set('date')} />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <TimeField label="Start" value={form.startTime} onChange={set('startTime')} />
        {running ? <View style={{ flex: 1, gap: 6 }}><Text style={{ color: colors.foreground, fontWeight: '500' }}>End</Text><Txt muted>Still running. Stop the timer to set the end.</Txt></View> : <TimeField label="End" value={form.endTime} onChange={set('endTime')} />}
      </View>
      {crosses ? <Txt variant="small" muted>The end is not after the start, so this block crosses midnight and ends the next day.</Txt> : null}
      <Field label="Note (optional)" value={form.note} onChangeText={set('note')} maxLength={500} />
      {problem ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{problem}</Text> : null}
      {clash ? (
        <View testID="time-clash" accessibilityLiveRegion="polite" style={{ gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.warning }}>
          <Text style={{ color: colors.foreground }}>{clash.message}</Text>
          {clash.fit
            ? <Button title={`Shorten to the free time (${fmtTimeOfDay(timeStrInTz(Date.parse(clash.fit.start_at), tz))}–${fmtTimeOfDay(timeStrInTz(Date.parse(clash.fit.end_at), tz))}, ${mins((Date.parse(clash.fit.end_at) - Date.parse(clash.fit.start_at)) / 60_000)})`} variant="ghost" onPress={() => save(clash.form, true)} />
            : <Txt variant="small" muted>None of that time is free. Pick other times, or edit the entry that is already there.</Txt>}
        </View>
      ) : null}
    </Sheet>
  )
}
