import { useCallback, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { Button, Txt } from '../../ui'

export type Scope = 'this' | 'following' | 'all'
const CHOICES: { value: Scope; label: string; hint: string }[] = [
  { value: 'this', label: 'This event', hint: 'Only this one. The others stay as they are.' },
  { value: 'following', label: 'This and following events', hint: 'This one and every later one. Earlier ones are not touched.' },
  { value: 'all', label: 'All events', hint: 'The whole series, past and future.' },
]

/**
 * Asks how much of a repeating event a change reaches. `const [ask, sheet] = useScope()`, render `{sheet}` INSIDE the sheet that asks (iOS drops a
 * modal opened beside one that is already up), then `await ask('edit', { ruleChanged })` → the scope, or null when cancelled.
 */
export function useScope() {
  const { colors, radius } = useTheme()
  const [req, setReq] = useState<{ kind: 'edit' | 'delete'; ruleChanged: boolean } | null>(null)
  const [choice, setChoice] = useState<Scope>('this')
  const resolver = useRef<((s: Scope | null) => void) | null>(null)
  const ask = useCallback((kind: 'edit' | 'delete', { ruleChanged = false } = {}) => new Promise<Scope | null>((resolve) => {
    resolver.current?.(null)
    resolver.current = resolve
    setChoice(ruleChanged ? 'following' : 'this')
    setReq({ kind, ruleChanged })
  }), [])
  const close = (value: Scope | null) => { resolver.current?.(value); resolver.current = null; setReq(null) }
  const deleting = req?.kind === 'delete'
  const sheet = (
    <Sheet visible={!!req} title={deleting ? 'Delete repeating event' : 'Edit repeating event'} onClose={() => close(null)}
      footer={<Button title={deleting ? 'Delete' : 'Save'} accessibilityLabel={deleting ? 'Delete chosen events' : 'Save chosen events'} variant={deleting ? 'danger' : 'primary'} onPress={() => close(choice)} />}>
      <View accessibilityRole="radiogroup" style={{ gap: 8 }}>
        {CHOICES.map((c) => {
          const off = c.value === 'this' && !!req?.ruleChanged
          const on = choice === c.value
          const hint = off ? 'A change to how it repeats applies to a series, not to one event.' : c.hint
          return (
            <Pressable key={c.value} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: off }} accessibilityLabel={c.label} accessibilityHint={hint} disabled={off} onPress={() => setChoice(c.value)}
              style={{ flexDirection: 'row', gap: 12, padding: 12, minHeight: 56, borderRadius: radius.lg, borderWidth: 1, borderColor: on ? colors.primary : colors.border, backgroundColor: on ? colors.accent : 'transparent', opacity: off ? 0.45 : 1 }}>
              <View style={{ width: 20, height: 20, marginTop: 1, borderRadius: 10, borderWidth: 2, borderColor: on ? colors.primary : colors.mutedForeground, alignItems: 'center', justifyContent: 'center' }}>
                {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary }} /> : null}
              </View>
              <View style={{ flex: 1 }}><Txt>{c.label}</Txt><Txt variant="small" muted>{hint}</Txt></View>
            </Pressable>
          )
        })}
      </View>
    </Sheet>
  )
  return [ask, sheet] as const
}
