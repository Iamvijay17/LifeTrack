import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'
import { HABIT_COLORS, WEEKDAY_OPTIONS } from '@lifetrack/constants/defaults'
import { blankHabit, habitFormSchema, habitToForm } from '@lifetrack/schemas'
import { api } from '../../data/client'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { COLOR_NAMES } from '../../ui/colorNames'
import { Chip, ChipGroup, DateField } from '../../ui/controls'
import { FieldError } from '../../ui/faults'
import { Button, Field } from '../../ui'
import type { RowOf } from '../../data/rows'

export function HabitForm({ visible, habit, today, onClose }: { visible: boolean; habit: RowOf<'habits'> | null; today: string; onClose: () => void }) {
  const { colors } = useTheme()
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(habitFormSchema, blankHabit(today, HABIT_COLORS[0]))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(habit ? habitToForm(habit) : blankHabit(today, HABIT_COLORS[0]), habit) }, [visible, habit?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed

  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    if (habit) await api.saveEdit('habits', edit(), v) // logs are untouched: history is preserved
    else await api.addRow('habits', newId, v)
    return true
  })
  const days = (values.days_of_week ?? []) as number[]
  const chain = useFieldChain(['name', 'description'])
  return (
    <Sheet visible={visible} title={habit ? 'Edit habit' : 'New habit'} onClose={onClose} {...guard} saving={pending} footer={<Button title={habit ? 'Save changes' : 'Create habit'} onPress={save} loading={pending} />}>
      <Field label="Name" {...chain('name')} value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} placeholder="e.g. Read 20 pages" autoFocus={!habit} maxLength={80} />
      <Field label="Description (optional)" {...chain('description')} value={values.description} onChangeText={(t) => set('description', t)} maxLength={300} />
      <ChipGroup label="Repeats" value={values.frequency} options={[{ value: 'daily', label: 'Every day' }, { value: 'custom', label: 'Specific days' }, { value: 'weekly', label: 'X times a week' }]} onChange={(v) => set('frequency', v)} />
      {values.frequency === 'custom' ? (
        <View style={{ gap: 6 }}>
          <Text style={{ color: colors.foreground, fontWeight: '500' }}>Days</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(WEEKDAY_OPTIONS as [string, number][]).map(([label, n]) => <Chip key={n} label={label} selected={days.includes(n)} onPress={() => set('days_of_week', days.includes(n) ? days.filter((x) => x !== n) : [...days, n])} />)}
          </View>
          <FieldError>{errors.days_of_week}</FieldError>
        </View>
      ) : null}
      {values.frequency === 'weekly' ? <Field label="Times per week" value={String(values.weekly_target ?? '')} onChangeText={(t) => set('weekly_target', t as unknown as number)} error={errors.weekly_target} keyboardType="number-pad" maxLength={1} /> : null}
      <DateField label="Start date" value={values.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} />
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.foreground, fontWeight: '500' }}>Colour</Text>
        <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
          {HABIT_COLORS.map((c: string) => (
            <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Colour ${COLOR_NAMES[c] ?? c}`} accessibilityState={{ selected: values.color === c }} onPress={() => set('color', c)} hitSlop={6}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c, borderWidth: values.color === c ? 3 : 0, borderColor: colors.foreground }} />
          ))}
        </View>
      </View>
    </Sheet>
  )
}
