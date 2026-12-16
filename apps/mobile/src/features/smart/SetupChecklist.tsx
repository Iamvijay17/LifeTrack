import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { skipKey } from '@lifetrack/core/setupCompletion'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { ProgressBar } from '../../ui/controls'
import { Button } from '../../ui'
import { bannerActions, closeSmartModal, openSmartModal, useOverlaySlot, useSmartModal } from './state'
import { iconFor } from './visuals'
import { useSetup } from './useSetup'

/**
 * Every area of setup in one list: done, still to do (with what exactly is missing) or skipped. Each open row has an "Add" button that opens the form
 * for just that area; a skipped row can be turned back on ("Ask me again") so its banner returns.
 */
export function SetupChecklist() {
  const { colors, radius } = useTheme()
  const { completion, ready } = useSetup()
  if (!ready) return <Text accessibilityLabel="Loading setup checklist" style={{ color: colors.mutedForeground }}>Loading…</Text>
  return (
    <View style={{ gap: 12 }}>
      <ProgressBar value={completion.percent} label={`Setup ${completion.percent}% complete`} />
      {completion.sections.map((s: any) => {
        const skipped = !s.complete && !s.ask.length
        return (
          <View key={s.key} testID={`setup-${s.key}`} accessibilityLabel={`${s.label}: ${s.complete ? 'done' : skipped ? 'skipped' : 'open'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border }}>
            <Ionicons name={s.complete ? 'checkmark-circle' : skipped ? 'eye-off-outline' : iconFor(s.icon)} size={22} color={s.complete ? colors.success : colors.mutedForeground} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.foreground, fontWeight: '600' }}>{s.label}</Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {s.complete ? 'Done' : skipped ? 'You chose to skip this' : `Missing: ${s.ask.map((f: any) => f.label.replace(/ \(.*\)$/, '').toLowerCase()).join(', ')}`}
              </Text>
            </View>
            {!s.complete ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                {skipped ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Ask me again about ${s.label}`} onPress={() => bannerActions.skip(s.fields.map((f: any) => skipKey(s.key, f.key)), false)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
                    <Text style={{ color: colors.mutedForeground }}>Ask again</Text>
                  </Pressable>
                ) : null}
                <Pressable accessibilityRole="button" accessibilityLabel={`Add ${s.label} details`} onPress={() => openSmartModal({ modal: 'missing-info', section: s.key })} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
                  <Text style={{ color: colors.primary, fontWeight: '600' }}>Add</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

/** The checklist in a sheet, opened from the "See what's left" banner. */
export function SetupChecklistSheet() {
  const modal = useSmartModal()
  const granted = useOverlaySlot('setup-checklist', modal?.modal === 'setup-checklist', { priority: 40 })
  if (!granted) return null
  return (
    <Sheet visible title="Finish setting up LifeTrack" onClose={closeSmartModal} footer={<Button title="Done" variant="ghost" onPress={closeSmartModal} />}>
      <SetupChecklist />
    </Sheet>
  )
}
