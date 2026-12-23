import { Text, View } from 'react-native'
import { REST_PRESETS, REST_STEP_SECONDS, restClock, restWords } from '@lifetrack/core/restTimer'
import { useTheme } from '../../providers/ThemeProvider'
import { Button } from '../../ui'
import { useAccent } from '../../ui/accent'
import { ChipGroup } from '../../ui/controls'
import { restTimer, useRestTimer } from './useRestTimer'

/** How long to rest; remembered on this device. */
export function RestLength() {
  const { length } = useRestTimer()
  return <ChipGroup label="Rest between sets" value={String(length)} options={REST_PRESETS.map((s) => ({ value: String(s), label: restClock(s) }))} onChange={(v) => restTimer.pick(Number(v))} />
}

/**
 * The workout sheet's footer: the rest timer next to Save, so both stay in reach however long the list of sets gets. The timer never
 * touches the form or disables Save. Screen readers hear the start and the end (announced by the timer), not every second.
 */
export function WorkoutFooter({ title, onSave, saving, canRest }: { title: string; onSave: () => void; saving: boolean; canRest: boolean }) {
  const { colors } = useTheme()
  const accent = useAccent()
  const { length, rest, done, left } = useRestTimer()
  return (
    <View style={{ gap: 8 }}>
      {rest ? (
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text accessibilityRole="timer" accessibilityLabel={`Rest, ${restWords(left)} left`} style={{ flex: 1, color: colors.foreground, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{restClock(left)}</Text>
            <Button title={`+${REST_STEP_SECONDS} s`} accessibilityLabel={`Add ${REST_STEP_SECONDS} seconds of rest`} variant="ghost" onPress={restTimer.add} />
            <Button title="Skip" accessibilityLabel="Skip rest" variant="ghost" onPress={restTimer.skip} />
          </View>
          {/* Steps with the clock instead of animating, so there is no motion to reduce. */}
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 6, borderRadius: 3, backgroundColor: colors.muted, overflow: 'hidden' }}>
            <View style={{ width: `${(left / rest.seconds) * 100}%`, height: 6, borderRadius: 3, backgroundColor: accent.from }} />
          </View>
        </View>
      ) : null}
      {done ? <Text style={{ color: colors.foreground, fontWeight: '600' }}>Rest over. Ready for your next set.</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {canRest && !rest ? <Button title={`Rest ${restClock(length)}`} accessibilityLabel={`Start rest, ${restWords(length)}`} variant="ghost" onPress={restTimer.start} /> : null}
        <View style={{ flex: 1 }}><Button title={title} onPress={onSave} loading={saving} /></View>
      </View>
    </View>
  )
}
