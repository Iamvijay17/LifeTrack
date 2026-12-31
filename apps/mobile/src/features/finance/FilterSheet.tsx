import { Text, View } from 'react-native'
import { PAYMENT_METHODS, PERIOD_PRESETS, SORTS, TX_TYPES } from '@lifetrack/core/finance'
import { parseMoney } from '@lifetrack/utils'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { Chip, DateField } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'

export interface FilterState { types: string[]; categories: string[]; methods: string[]; recurring: '' | 'yes' | 'no'; q: string; minText: string; maxText: string }
export interface Period { preset: string; shift: number; from: string; to: string }
export const EMPTY_FILTERS: FilterState = { types: [], categories: [], methods: [], recurring: '', q: '', minText: '', maxText: '' }

/** The query the filters stand for. An amount that cannot be read narrows nothing (the field says so). */
export const toQuery = ({ minText, maxText, ...f }: FilterState) => ({ ...f, min: minText.trim() ? parseMoney(minText) : null, max: maxText.trim() ? parseMoney(maxText) : null })
const amountError = (text: string) => (text.trim() && parseMoney(text) === null ? 'Enter a number, e.g. 250' : undefined)

function Choices({ label, options, selected, onToggle }: { label: string; options: { value: string; label: string }[]; selected: string[]; onToggle: (v: string) => void }) {
  const { colors } = useTheme()
  if (!options.length) return null
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: '500' }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map((o) => <Chip key={o.value} label={o.label} selected={selected.includes(o.value)} onPress={() => onToggle(o.value)} />)}
      </View>
    </View>
  )
}

const same = (v: string) => ({ value: v, label: v })
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

/** Bottom sheet with the date range, every filter and the sort order. Changes apply at once. */
export function FilterSheet({ visible, onClose, period, resolved, onPeriod, filters: f, onFilters, onClear, sort, onSort, categories }: {
  visible: boolean; onClose: () => void; period: Period; resolved: { from: string; to: string }; onPeriod: (p: Period) => void
  filters: FilterState; onFilters: (f: FilterState) => void; onClear: () => void; sort: string; onSort: (s: string) => void; categories: string[]
}) {
  const set = <K extends keyof FilterState>(key: K, value: FilterState[K]) => onFilters({ ...f, [key]: value })
  const chain = useFieldChain(['min', 'max'])
  const setDay = (key: 'from' | 'to') => (v: string) => onPeriod({ preset: 'custom', shift: 0, from: resolved.from, to: resolved.to, [key]: v })
  return (
    <Sheet visible={visible} title="Dates and filters" onClose={onClose} footer={<Button title="Done" onPress={onClose} />}>
      <Choices label="Date range" options={PERIOD_PRESETS} selected={[period.preset]}
        onToggle={(preset) => onPeriod(preset === 'custom' ? { preset, shift: 0, from: resolved.from, to: resolved.to } : { preset, shift: 0, from: '', to: '' })} />
      {period.preset === 'custom' ? (<>
        <DateField label="From date" value={resolved.from} onChange={setDay('from')} />
        <DateField label="To date" value={resolved.to} onChange={setDay('to')} />
      </>) : null}
      <Choices label="Type" options={TX_TYPES} selected={f.types} onToggle={(v) => set('types', toggle(f.types, v))} />
      <Choices label="Categories" options={categories.map(same)} selected={f.categories} onToggle={(v) => set('categories', toggle(f.categories, v))} />
      <Choices label="Payment methods" options={(PAYMENT_METHODS as string[]).map(same)} selected={f.methods} onToggle={(v) => set('methods', toggle(f.methods, v))} />
      <Choices label="Recurring" options={[{ value: 'yes', label: 'Recurring only' }, { value: 'no', label: 'Not recurring' }]} selected={[f.recurring]}
        onToggle={(v) => set('recurring', f.recurring === v ? '' : (v as 'yes' | 'no'))} />
      <Field label="Minimum amount" {...chain('min')} value={f.minText} onChangeText={(t) => set('minText', t)} error={amountError(f.minText)} keyboardType="decimal-pad" />
      <Field label="Maximum amount" {...chain('max')} value={f.maxText} onChangeText={(t) => set('maxText', t)} error={amountError(f.maxText)} keyboardType="decimal-pad" />
      <Choices label="Sort by" options={SORTS} selected={[sort]} onToggle={onSort} />
      <Txt variant="small" muted>Filters stay when you change dates.</Txt>
      <Button title="Clear filters" variant="ghost" onPress={onClear} />
    </Sheet>
  )
}
