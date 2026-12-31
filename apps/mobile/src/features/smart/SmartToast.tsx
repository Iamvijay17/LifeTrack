import { useEffect, useRef, useState } from 'react'
import { Animated, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '../../providers/ThemeProvider'
import { useKeyboardHeight } from '../../ui/keyboard'
import { useReducedMotion } from '../../ui/motion'

export interface ToastInput { id?: string; tone?: 'info' | 'success' | 'warning' | 'danger'; title: string; description?: string; action?: { label: string; onPress: () => void }; duration?: number; dedupeMs?: number; now?: number }
interface Toast extends Required<Pick<ToastInput, 'tone' | 'title'>> { id: string; description?: string; action?: ToastInput['action']; duration: number }

let current: Toast | null = null
const subs = new Set<(t: Toast | null) => void>()
const shownAt = new Map<string, number>()

/**
 * Show a smart toast. The same `id` is not shown again within `dedupeMs` (so a retry loop or two devices' echoes cannot stack identical toasts), and a
 * toast with an id replaces the one on screen with that id. Only one is ever on screen. Returns false when it was suppressed.
 */
export function showSmartToast({ id, tone = 'info', title, description, action, duration = 5000, dedupeMs = 4000, now = Date.now() }: ToastInput) {
  const key = id ?? `${tone}:${title}`
  const last = shownAt.get(key)
  if (last != null && now - last < dedupeMs) return false
  shownAt.set(key, now)
  current = { id: key, tone, title, description, action, duration }
  subs.forEach((f) => f(current))
  return true
}
/** After a save that changes nothing on the screen by itself, such as a form that stays open. The same words as on the web. */
export const toastSaved = (title: string) => showSmartToast({ tone: 'success', title, dedupeMs: 0 })
export const dismissSmartToast = () => { current = null; subs.forEach((f) => f(null)) }
/** For tests: forget what was shown. */
export const resetSmartToasts = () => { shownAt.clear(); current = null }

/** Mount once near the root of the signed-in app: draws the toast above the tab bar, or above the keyboard, and removes it after its time. */
export function SmartToastHost() {
  const { colors, radius } = useTheme()
  const insets = useSafeAreaInsets()
  const off = useReducedMotion()
  const keyboard = useKeyboardHeight()
  const [toast, setToast] = useState<Toast | null>(current)
  const fade = useRef(new Animated.Value(0)).current
  useEffect(() => { subs.add(setToast); return () => { subs.delete(setToast) } }, [])
  useEffect(() => {
    if (!toast) return
    fade.setValue(off ? 1 : 0)
    if (!off) Animated.timing(fade, { toValue: 1, duration: 180, useNativeDriver: true }).start()
    const t = setTimeout(dismissSmartToast, toast.duration)
    return () => clearTimeout(t)
  }, [toast, off, fade])
  if (!toast) return null
  const tint = toast.tone === 'success' ? colors.success : toast.tone === 'warning' ? colors.warning : toast.tone === 'danger' ? colors.danger : colors.primary
  return (
    <Animated.View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 1 /* it is mounted before the screens, which would otherwise be drawn over it */, left: 12, right: 12, bottom: insets.bottom + (keyboard ? keyboard + 12 : 72), opacity: fade, transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }}>
      <View accessibilityRole={toast.tone === 'danger' ? 'alert' : undefined} accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
        <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: tint }} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.foreground, fontWeight: '600', fontSize: 14 }}>{toast.title}</Text>
          {toast.description ? <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>{toast.description}</Text> : null}
        </View>
        {toast.action ? (
          <Pressable accessibilityRole="button" accessibilityLabel={toast.action.label} hitSlop={8} onPress={() => { toast.action?.onPress(); dismissSmartToast() }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }}>
            <Text style={{ color: colors.primary, fontWeight: '600' }}>{toast.action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  )
}
