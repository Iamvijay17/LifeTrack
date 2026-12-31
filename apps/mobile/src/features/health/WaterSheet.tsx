import { useState } from 'react'
import { View } from 'react-native'
import { WATER_PRESETS, isValidCustomWater } from '@lifetrack/core/health'
import { lastWaterEntry } from '@lifetrack/core/healthTracking'
import { drinksTotal } from '@lifetrack/core/nutrition'
import { fmtMl, timeStrInTz } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useTable } from '../../data/useTable'
import { useAction } from '../../hooks/useAction'
import { useSettings } from '../../hooks/useSettings'
import { Sheet } from '../../ui/Sheet'
import { ProgressBar } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'

/**
 * Adds water to the day's total. Each drink is saved as an entry (the same ones Food & Nutrition lists), so "Undo" removes exactly the last one.
 * If the entries can't be read (locked, or the table is missing) only the total changes, and "Undo" takes back what was added here, newest first.
 */
export function WaterSheet({ visible, onClose, date, current, goal }: { visible: boolean; onClose: () => void; date: string; current: number; goal: number }) {
  const [custom, setCustom] = useState('')
  const [added, setAdded] = useState<number[]>([])
  const water = useTable('water_logs')
  const { settings } = useSettings()
  const keepsEntries = !water.error
  const total = Math.max(current, drinksTotal(water.rows, date))
  const lastEntry: RowOf<'water_logs'> | null = keepsEntries ? lastWaterEntry(water.rows, date) : null
  const undoAmount: number | undefined = lastEntry ? lastEntry.amount_ml : !keepsEntries && total > 0 ? added.at(-1) : undefined
  const [add, adding] = useAction(async (ml: number) => {
    if (keepsEntries) await api.logWater(date, ml, timeStrInTz(new Date(), settings.timezone))
    else { await api.addWater(date, ml); setAdded((a) => [...a, ml]) }
    return true
  })
  const [undo, undoing] = useAction(async () => {
    if (lastEntry) await api.removeWaterLog(lastEntry)
    else if (undoAmount) { await api.addWater(date, -undoAmount); setAdded((a) => a.slice(0, -1)) }
  })
  const pending = adding || undoing || water.loading
  const n = Number(custom)
  const canAddCustom = !pending && isValidCustomWater(n)
  // Beside the field, and on the keyboard's own key: below the field, the button was behind the keyboard on a small screen.
  const addCustom = async () => { if (canAddCustom && await add(Math.floor(n))) setCustom((now) => (now === custom ? '' : now)) } // the next amount may be typed by now
  return (
    <Sheet visible={visible} title="Log water" onClose={onClose}>
      <Txt muted>{water.loading ? 'Loading…' : `${fmtMl(total)}${goal ? ` of ${fmtMl(goal)}` : ''} today`}</Txt>
      {goal > 0 ? <ProgressBar value={(total / goal) * 100} label="Water progress" /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {WATER_PRESETS.map((ml: number) => <View key={ml} style={{ minWidth: '45%', flexGrow: 1 }}><Button title={`+${fmtMl(ml)}`} variant="ghost" disabled={pending} onPress={() => add(ml)} /></View>)}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <View style={{ flex: 1 }}><Field label="Custom amount (ml)" value={custom} onChangeText={setCustom} keyboardType="number-pad" maxLength={4} returnKeyType="done" onSubmitEditing={addCustom} /></View>
        <Button title="Add" disabled={!canAddCustom} onPress={addCustom} />
      </View>
      {undoAmount != null ? <Button title={`Undo last ${fmtMl(undoAmount)}`} variant="ghost" disabled={pending} onPress={() => undo()} /> : null}
    </Sheet>
  )
}
