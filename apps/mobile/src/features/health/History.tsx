import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { HISTORY_METRIC_FILTERS, filterHistory, paginate } from '@lifetrack/core/healthTracking'
import { importedNote } from '@lifetrack/core/healthImport'
import { historyLine } from '@lifetrack/core/health'
import { SLEEP_QUALITY_LABELS, fmtDay, sleepQualityLabel, plural } from '@lifetrack/utils'
import { useTheme } from '../../providers/ThemeProvider'
import { DateField, SelectField } from '../../ui/controls'
import { details } from '../../ui/details'
import { Button, Card, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'

const NONE = { date: '', quality: '', goal: '', has: '' }

/** Every daily log, newest first, with filters and pages; choosing one opens it in the daily log. */
export function History({ logs, today, goalMinutes, onSelect }: { logs: RowOf<'health_logs'>[]; today: string; goalMinutes: number; onSelect: (date: string) => void }) {
  const { colors } = useTheme()
  const [filters, setFilters] = useState(NONE)
  const [page, setPage] = useState(0)
  const [show, setShow] = useState(false)
  const set = (key: keyof typeof NONE, value: string) => { setFilters((f) => ({ ...f, [key]: value })); setPage(0) }
  const { date, ...rest } = filters
  const found = filterHistory(logs, { ...rest, from: date, to: date }, { goalMinutes })
  const shown: { rows: RowOf<'health_logs'>[]; page: number; pages: number; total: number } = paginate(found, page)
  const active = Object.values(filters).filter(Boolean).length
  return (
    <Card>
      <Txt variant="heading">History</Txt>
      {logs.length === 0 ? <Txt muted>Your daily logs will appear here.</Txt> : (
        <View style={{ gap: 8 }}>
          <Button title={show ? 'Hide filters' : active ? `Filters (${active})` : 'Filters'} variant="ghost" onPress={() => setShow((s) => !s)} />
          {show ? (
            <View style={{ gap: 8 }}>
              <DateField label="Find a date" value={filters.date} onChange={(v) => set('date', v)} clearable />
              <SelectField label="Sleep quality" value={filters.quality} onChange={(v) => set('quality', v)} options={[{ value: '', label: 'Any quality' }, ...SLEEP_QUALITY_LABELS.map((label, i) => ({ value: String(i + 1), label }))]} />
              <SelectField label="Sleep goal" value={filters.goal} onChange={(v) => set('goal', v)} options={[{ value: '', label: 'Any sleep length' }, { value: 'met', label: 'Sleep goal met' }, { value: 'missed', label: 'Sleep goal missed' }]} />
              <SelectField label="Logged data" value={filters.has} onChange={(v) => set('has', v)} options={HISTORY_METRIC_FILTERS} />
              {active ? <Button title="Clear filters" variant="ghost" onPress={() => { setFilters(NONE); setPage(0) }} /> : null}
            </View>
          ) : null}
          {active ? <Txt variant="small" muted>{found.length} of {plural(logs.length, 'log')}</Txt> : null}
          {found.length === 0 ? (
            <View style={{ gap: 8 }}>
              <Txt muted>No logs match these filters.</Txt>
              {filters.date ? <Button title={`Log ${fmtDay(filters.date, 'd MMM yyyy')}`} variant="ghost" onPress={() => onSelect(filters.date)} /> : null}
            </View>
          ) : null}
          {shown.rows.map((x) => { const logged = [x.sleep_quality ? `${sleepQualityLabel(x.sleep_quality)} sleep` : '', historyLine(x), importedNote(x)].filter(Boolean); return (
            <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={`Open ${fmtDay(x.log_date, 'd MMMM')}`} accessibilityValue={details(...logged)} onPress={() => onSelect(x.log_date)} style={{ paddingVertical: 10, minHeight: 44 }}>
              <Text style={{ color: colors.foreground, fontWeight: '500' }}>{fmtDay(x.log_date, x.log_date.slice(0, 4) === today.slice(0, 4) ? 'EEE, d MMM' : 'EEE, d MMM yyyy')}</Text>
              <Txt variant="small" muted>{logged.join('  ·  ')}</Txt>
            </Pressable>
          ) })}
          {shown.pages > 1 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Button title="Newer" variant="ghost" disabled={shown.page === 0} onPress={() => setPage(shown.page - 1)} />
              <Txt variant="small" muted>Page {shown.page + 1} of {shown.pages}</Txt>
              <Button title="Older" variant="ghost" disabled={shown.page >= shown.pages - 1} onPress={() => setPage(shown.page + 1)} />
            </View>
          ) : null}
        </View>
      )}
    </Card>
  )
}
