import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { withAlpha } from '@lifetrack/design-tokens'
import { nameSets, SET_TYPES, setTypeOf } from '@lifetrack/core/workoutSets'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useTheme } from '../../providers/ThemeProvider'
import { Button, Field } from '../../ui'
import { useAccent } from '../../ui/accent'
import { CheckCircle } from '../../ui/motion'
import { Sheet } from '../../ui/Sheet'
import type { DraftSet } from '../../lib/coreTypes'

/**
 * The sets (reps × weight) of one exercise in the workout form. Each set's number opens a sheet to mark the set or remove it. In a new workout (`onTick`)
 * a set can be ticked off, which starts the rest; the tick is not saved.
 */
export function WorkoutSets({ sets, onChange, onTick }: { sets: DraftSet[]; onChange: (sets: DraftSet[]) => void; onTick?: (k: number) => void }) {
  const { colors, radius } = useTheme()
  const accent = useAccent()
  const [sheet, setSheet] = useState({ open: false, k: 0 })
  const names = nameSets(sets)
  const chain = useFieldChain(sets.flatMap((_, k) => [`${k} reps`, `${k} kg`]))
  const edit = (k: number, patch: Partial<DraftSet>) => onChange(sets.map((s, q) => (q === k ? { ...s, ...patch } : s)))
  const remove = (k: number) => onChange(sets.filter((_, q) => q !== k))
  const close = () => setSheet((x) => ({ ...x, open: false }))
  return (<>
    {sets.map((s, k) => {
      const { mark, name, type } = names[k], kind = setTypeOf(s)
      return (
        <View key={k} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={kind === 'warmup' ? name : `${name}, ${type.toLowerCase()}`} onPress={() => setSheet({ open: true, k })}
            style={{ width: 44, minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: kind === 'normal' ? 'transparent' : withAlpha(accent.from, 0.15), alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: kind === 'normal' ? colors.mutedForeground : accent.text, fontWeight: kind === 'normal' ? '400' : '700' }}>{mark}</Text>
          </Pressable>
          <View style={{ flex: 1 }}><Field label="Reps" {...chain(`${k} reps`)} accessibilityLabel={`${name} reps`} value={String(s.reps ?? '')} onChangeText={(t) => edit(k, { reps: t })} keyboardType="number-pad" maxLength={4} /></View>
          <View style={{ flex: 1 }}><Field label="kg" {...chain(`${k} kg`)} accessibilityLabel={`${name} weight`} value={String(s.weight ?? '')} onChangeText={(t) => edit(k, { weight: t })} keyboardType="decimal-pad" maxLength={6} /></View>
          {onTick
            ? <View style={{ height: 48, justifyContent: 'center' }}><CheckCircle done={!!s.done} label={`${name} done`} onPress={() => onTick(k)} /></View>
            : <Button title="✕" accessibilityLabel={`Remove ${name}`} variant="ghost" onPress={() => remove(k)} />}
        </View>
      )
    })}
    <Sheet visible={sheet.open} title={names[sheet.k]?.name ?? ''} onClose={close}>
      {SET_TYPES.map((t) => {
        const selected = !!sets[sheet.k] && setTypeOf(sets[sheet.k]) === t.value
        return (
          <Pressable key={t.value} accessibilityRole="radio" accessibilityState={{ selected }} accessibilityLabel={t.label} onPress={() => { edit(sheet.k, { type: t.value as DraftSet['type'] }); close() }}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: 8, backgroundColor: selected ? colors.accent : 'transparent' }}>
            <Text style={{ width: 18, textAlign: 'center', color: colors.mutedForeground, fontWeight: '700' }}>{t.mark || '1'}</Text>
            <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: selected ? '600' : '400' }}>{t.label}</Text>
          </Pressable>
        )
      })}
      <Button title="Remove set" variant="danger" onPress={() => { remove(sheet.k); close() }} />
    </Sheet>
  </>)
}
