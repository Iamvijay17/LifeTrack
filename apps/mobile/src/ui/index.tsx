import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { ActivityIndicator, Animated, codegenNativeCommands, Keyboard, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { ScrollPage } from '../lib/toTop'
import { useTheme } from '../providers/ThemeProvider'
import { FadeIn, Gradient, PressableScale, useEntrance } from './motion'

/** Safe-area aware screen. `scroll` + keyboard avoidance keep inputs visible on both platforms (Android draws edge to edge, so the system no longer makes room by itself). */
export function Screen({ children, scroll = true, scrollRef, edges = ['top', 'left', 'right'] as const, style }: { children: ReactNode; scroll?: boolean; scrollRef?: Ref<ScrollPage>; edges?: readonly ('top' | 'bottom' | 'left' | 'right')[]; style?: ViewStyle }) {
  const { colors, spacing } = useTheme()
  const inner = scroll
    ? <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}><FadeIn style={{ gap: spacing.md, flexGrow: 1 }}>{children}</FadeIn></ScrollView>
    : <View style={{ flex: 1, padding: spacing.lg, gap: spacing.md }}>{children}</View>
  return (
    <SafeAreaView edges={[...edges]} style={[{ flex: 1, backgroundColor: colors.background }, style]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">{inner}</KeyboardAvoidingView>
    </SafeAreaView>
  )
}

export function Txt({ children, variant = 'body', muted, style }: { children: ReactNode; variant?: 'title' | 'heading' | 'body' | 'small'; muted?: boolean; style?: object }) {
  const { colors } = useTheme()
  return <Text style={[styles[variant], { color: muted ? colors.mutedForeground : colors.foreground }, style]}>{children}</Text>
}

export function Button({ title, onPress, loading, variant = 'primary', disabled, accessibilityLabel }: { title: string; accessibilityLabel?: string; onPress: () => void; loading?: boolean; variant?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }) {
  const { colors, radius } = useTheme()
  const fg = variant === 'ghost' ? colors.foreground : colors.primaryForeground
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }} disabled={disabled || loading} onPress={onPress}
      style={{ minHeight: 48, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: variant === 'danger' ? colors.dangerSolid : variant === 'ghost' ? colors.card : colors.primarySolid, opacity: disabled || loading ? 0.6 : 1, borderWidth: variant === 'ghost' ? 1 : 0, borderColor: colors.border, paddingHorizontal: 16 }}>
      {variant === 'primary' ? <Gradient from="#7C3AED" to="#6246EA" /> : null}
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '600', fontSize: 16 }}>{title}</Text>}
    </PressableScale>
  )
}

/** Ref type for a Field's input (use with `inputRef` to move focus with the return key). */
export type InputRef = React.ComponentRef<typeof TextInput>
/**
 * Opens the keyboard for a field that takes the focus by itself, on Android. A field in a sheet gets the focus before the sheet's window is in front, and
 * Android drops the request for the keyboard: the field looked ready, but nothing opened until a tap. How long the window takes differs per phone, so ask
 * again until the keyboard has been seen. That goes to the field directly: `focus()` does nothing for a field that has the focus, and a blur in between
 * would close a keyboard that is just coming up.
 */
const FieldCommands = codegenNativeCommands<{ focus: (field: InputRef) => void }>({ supportedCommands: ['focus'] })
const ASK_EVERY_MS = 300
const MAX_ASKS = 10
function useLateFocus(field: React.RefObject<InputRef | null>, on: boolean) {
  useEffect(() => {
    if (!on) return
    let asks = 0
    let seen = Keyboard.isVisible()
    const sub = Keyboard.addListener('keyboardDidShow', () => { seen = true })
    let timer = setTimeout(function ask() {
      const f = field.current
      if (!f) return
      if (asks === 0) f.focus()
      else if (seen || !f.isFocused()) return // it is there, or the person has moved on
      else FieldCommands.focus(f)
      if (++asks < MAX_ASKS) timer = setTimeout(ask, ASK_EVERY_MS)
    }, ASK_EVERY_MS)
    return () => { sub.remove(); clearTimeout(timer) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, when the field appears
}

export function Field({ label, error, inputRef, style, autoFocus, ...input }: { label: string; error?: string; inputRef?: React.Ref<InputRef> } & TextInputProps) {
  const { colors, radius } = useTheme()
  const [focus, setFocus] = useState(false)
  const own = useRef<InputRef | null>(null)
  const late = !!autoFocus && Platform.OS === 'android'
  useLateFocus(own, late)
  const setRef = useCallback((node: InputRef | null) => {
    own.current = node
    if (typeof inputRef === 'function') inputRef(node)
    else if (inputRef) (inputRef as React.MutableRefObject<InputRef | null>).current = node
  }, [inputRef])
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.foreground, fontWeight: '500' }}>{label}</Text>
      <TextInput ref={setRef} autoFocus={autoFocus && !late} accessibilityLabel={label} placeholderTextColor={colors.mutedForeground} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={[{ minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: error ? colors.danger : focus ? colors.primary : colors.border, backgroundColor: colors.surface2, color: colors.foreground, paddingHorizontal: 12, fontSize: 16 }, style]} {...input} />
      {error ? <FadeIn y={-4}><Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{error}</Text></FadeIn> : null}
    </View>
  )
}

export function Card({ children, onPress, style }: { children: ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  const { colors, radius } = useTheme()
  const enter = useEntrance()
  const base = { backgroundColor: colors.card, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 4 }
  // A card that is dimmed on purpose keeps its own opacity and simply doesn't animate.
  const move = StyleSheet.flatten(style)?.opacity == null ? enter : undefined
  return onPress
    ? <PressableScale scaleTo={0.985} accessibilityRole="button" onPress={onPress} enter={move} style={[base, style]}>{children}</PressableScale>
    : <Animated.View style={[base, style, move ? { opacity: move.opacity, transform: [{ translateY: move.translateY }] } : null]}>{children}</Animated.View>
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  heading: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2 },
  body: { fontSize: 16 },
  small: { fontSize: 13 },
})
