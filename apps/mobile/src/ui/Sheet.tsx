import { useEffect, useRef, type ReactNode } from 'react'
import { Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ScrollPage } from '../lib/toTop'
import { useTheme } from '../providers/ThemeProvider'
import { Button } from './index'
import { confirmDiscard } from './confirm'
import { ShowsFaults } from './faults'
import { useKeyboardOpen } from './keyboard'
import { FadeIn, useReducedMotion } from './motion'

interface SheetProps { visible: boolean; title: string; onClose: () => void; onBack?: () => void; closeLabel?: string; children: ReactNode; footer?: ReactNode; unsaved?: boolean; saving?: boolean; refused?: number }
/**
 * Bottom sheet for forms. The backdrop fades while the sheet springs up. Keyboard-aware, scrollable, safe-area padded; Android back closes it, or does
 * `onBack` where the sheet shows a second step.
 * For a form (`guard` of useZodForm gives the first and the last one): `unsaved`, whether something was entered: then Back and a tap beside the sheet, which
 * happen by accident, ask first, as on the web, and Cancel does not. `saving`: they do nothing while the answer is on its way. `refused`: see ShowsFaults.
 */
export function Sheet({ visible, title, onClose, onBack, closeLabel = 'Cancel', children, footer, unsaved, saving, refused }: SheetProps) {
  const { colors, radius } = useTheme()
  const insets = useSafeAreaInsets()
  const rise = useRef(new Animated.Value(260)).current
  const still = useReducedMotion()
  const typing = useKeyboardOpen()
  const list = useRef<ScrollPage>(null)
  const dismiss = async () => {
    if (saving || (unsaved && !(await confirmDiscard()))) return
    onClose()
  }
  useEffect(() => {
    if (visible) { rise.setValue(still ? 0 : 260); Animated.spring(rise, { toValue: 0, stiffness: 300, damping: 30, mass: 0.9, useNativeDriver: true }).start() }
  }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps -- it rises once per opening
  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={() => { if (onBack) onBack(); else void dismiss() }} statusBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <Pressable accessibilityLabel="Close" style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' }} onPress={() => { void dismiss() }} />
        <Animated.View testID="sheet" style={{ maxHeight: '90%', backgroundColor: colors.card, borderTopLeftRadius: radius.xxl, borderTopRightRadius: radius.xxl, paddingBottom: (typing ? 0 : insets.bottom) + 8, transform: [{ translateY: rise }] }}>
          <View accessibilityElementsHidden style={{ alignItems: 'center', paddingTop: 8 }}><View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border }} /></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text accessibilityRole="header" numberOfLines={2} style={{ flex: 1, color: colors.foreground, fontSize: 18, fontWeight: '600' }}>{title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={12} style={{ minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' }}>
              <Text style={{ color: colors.mutedForeground, fontSize: 16 }}>{closeLabel}</Text>
            </Pressable>
          </View>
          <ScrollView ref={list} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={{ padding: 16, gap: 14 }}><ShowsFaults refused={refused} list={list}>{children}</ShowsFaults></ScrollView>
          {footer ? <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/**
 * iOS cannot present a modal/alert while another modal is still dismissing (the new one is silently dropped), so anything
 * that opens a sheet or Alert right after closing a sheet should go through this. Android needs no delay.
 */
export const afterSheetClose = (fn: () => void) => { setTimeout(fn, Platform.OS === 'ios' ? 400 : 0) }

export interface MenuAction { label: string; onPress: () => void; destructive?: boolean; hidden?: boolean }
/** Context menu rendered as a sheet of actions (works identically on iOS and Android). */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title: string; actions: MenuAction[]; onClose: () => void }) {
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {actions.filter((a) => !a.hidden).map((a, i) => (
        <FadeIn key={a.label} delay={Math.min(i, 6) * 35}>
          <Button title={a.label} variant={a.destructive ? 'danger' : 'ghost'} onPress={() => { onClose(); afterSheetClose(a.onPress) }} />
        </FadeIn>
      ))}
    </Sheet>
  )
}
