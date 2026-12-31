import { useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { sameValue } from '@lifetrack/core/formChanges'
import { waterByHour, waterHistory } from '@lifetrack/core/healthWellness'
import { addDays, compareText, fmtDay, fmtMl, fmtTimeOfDay } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useTable } from '../../data/useTable'
import { useAction } from '../../hooks/useAction'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { BarChart } from '../../ui/charts'
import { confirm } from '../../ui/confirm'
import { DateNav, TimeField } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'
import { Facts } from './Facts'
import type { RowOf } from '../../data/rows'

const fieldsOf = (w: RowOf<'water_logs'>) => ({ ml: String(w.amount_ml), time: w.log_time?.slice(0, 5) ?? '' })

/** Daily totals and goal history, the separate drinks of a day (edit or delete), and the time of day you drink. */
export function WaterTab({ logs, today, goalMl }: { logs: RowOf<'health_logs'>[]; today: string; goalMl: number }) {
  const { colors } = useTheme()
  const { rows, loading, error } = useTable('water_logs')
  const [date, setDate] = useState<string | null>(null)
  const day = date ?? today
  const [editing, setEditing] = useState<RowOf<'water_logs'> | null>(null)
  const [form, setForm] = useState({ ml: '', time: '' })
  const history: { rows: { date: string; ml: number; met: boolean | null }[]; average: number | null; met: number | null } = waterHistory(logs, { goalMl, today, days: 30 })
  const chart = [...history.rows].reverse().map((r) => ({ label: fmtDay(r.date, 'd MMM'), value: r.ml }))
  const entries = rows.filter((w) => w.log_date === day).sort((a, b) => compareText(String(b.log_time ?? ''), String(a.log_time ?? '')))
  const total = logs.find((h) => h.log_date === day)?.water_ml ?? 0
  const hours = waterByHour(rows, { from: addDays(today, -29), to: today }).filter((h) => h.ml > 0).map((h) => ({ label: h.label, value: h.ml }))
  const [save, saving] = useSheetSave(!!editing, () => setEditing(null), async () => {
    const ml = Number(form.ml)
    if (!Number.isInteger(ml) || ml < 1 || ml > 5000) { Alert.alert('Check the amount', 'Enter a whole number from 1 to 5000.'); return }
    await api.editWaterLog(editing!, ml, form.time || null)
    return true
  })
  const [remove] = useAction((w: RowOf<'water_logs'>) => api.removeWaterLog(w), { errorTitle: 'Could not delete' })
  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Txt variant="heading">Last 30 days</Txt>
        <Facts items={[['Average on logged days', history.average == null ? null : fmtMl(history.average)], ['Days logged', history.rows.length], ['Goal met', history.met == null || !history.rows.length ? null : `${history.met} of ${history.rows.length} days`], ['Daily goal', goalMl > 0 ? fmtMl(goalMl) : null]]} />
        <BarChart data={chart} refLine={goalMl || undefined} color={colors.success} summary={`Water over ${chart.length} logged days, average ${fmtMl(history.average)}`} />
      </Card>
      {error ? <Card><Txt muted>{error.message}</Txt></Card> : (
        <>
          <Card>
            <Txt variant="heading">Drinks · {fmtMl(total)}</Txt>
            <DateNav date={day} today={today} onChange={setDate} />
            {entries.length === 0 ? <Txt muted>{loading ? 'Loading…' : 'No separate drinks on this day.'}</Txt> : entries.map((w) => (
              <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 4 }}>
                <Text style={{ color: colors.foreground, flex: 1 }}>{fmtTimeOfDay(w.log_time) || '—'} · {fmtMl(w.amount_ml)}</Text>
                <Button title="Edit" variant="ghost" accessibilityLabel={`Edit ${fmtMl(w.amount_ml)}`} onPress={() => { setForm(fieldsOf(w)); setEditing(w) }} />
                <Button title="Delete" variant="ghost" accessibilityLabel={`Delete ${fmtMl(w.amount_ml)}`} onPress={async () => { if (await confirm('Delete this water entry?', `${fmtMl(w.amount_ml)} comes off the day.`)) remove(w) }} />
              </View>
            ))}
          </Card>
          <Card>
            <Txt variant="heading">When you drink (30 days)</Txt>
            {hours.length === 0 ? <Txt muted>{loading ? 'Loading…' : 'Add drinks to see the time of day you have them.'}</Txt> : <BarChart data={hours} color={colors.secondary} summary={`Water by hour: ${hours.map((h) => `${h.label} ${fmtMl(h.value)}`).join(', ')}`} />}
          </Card>
        </>
      )}
      <Sheet visible={!!editing} title="Edit water entry" onClose={() => setEditing(null)} unsaved={!!editing && !sameValue(form, fieldsOf(editing))} saving={saving} footer={<Button title="Save" loading={saving} onPress={save} />}>
        <Field label="Amount (ml)" value={form.ml} onChangeText={(ml) => setForm((f) => ({ ...f, ml }))} keyboardType="number-pad" maxLength={4} />
        <TimeField label="Time" value={form.time} onChange={(time) => setForm((f) => ({ ...f, time }))} clearable />
      </Sheet>
    </View>
  )
}
