import { useState, type ReactElement } from 'react'
import { Text, View } from 'react-native'
import { supersetBlocks, supersetChoices } from '@lifetrack/core/workoutSets'
import { Button } from '../../ui'
import { useAccent } from '../../ui/accent'
import { ActionSheet } from '../../ui/Sheet'

/**
 * A list of exercises with every superset in a marked group. `children(exercise, index, superset)` draws one exercise and gives it a key.
 * `onSplit(index)`, in a form, adds the button that takes the group apart.
 */
export function SupersetBlocks<E>({ exercises, onSplit, children }: { exercises: E[]; onSplit?: (index: number) => void; children: (exercise: E, index: number, superset: number | null) => ReactElement }) {
  const accent = useAccent()
  return <>{supersetBlocks(exercises).map(({ superset, items }) => {
    const drawn = items.map(({ exercise, index }) => children(exercise, index, superset))
    if (!superset) return drawn[0]
    return (
      <View key={`superset-${superset}`} testID="superset" style={{ gap: onSplit ? 10 : 4, borderLeftWidth: 3, borderLeftColor: accent.from, paddingLeft: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text accessibilityRole="header" style={{ color: accent.text, fontSize: 13, fontWeight: '600' }}>Superset</Text>
          {onSplit ? <Button title="Split" accessibilityLabel="Split superset" variant="ghost" onPress={() => onSplit(items[0].index)} /> : null}
        </View>
        {drawn}
      </View>
    )
  })}</>
}

/** "Superset": pick the exercise to do together with this one; picking one of a group joins the group. Not there while there is nothing to join. */
export function SupersetButton({ exercises, index, onJoin }: { exercises: object[]; index: number; onJoin: (index: number, other: number) => void }) {
  const [open, setOpen] = useState(false)
  const choices = supersetChoices(exercises, index)
  if (!choices.length) return null
  return (<>
    <Button title="Superset" accessibilityLabel={`Superset: join exercise ${index + 1} with…`} variant="ghost" onPress={() => setOpen(true)} />
    <ActionSheet visible={open} title="Superset with…" actions={choices.map((c) => ({ label: c.label, onPress: () => onJoin(index, c.index) }))} onClose={() => setOpen(false)} />
  </>)
}
