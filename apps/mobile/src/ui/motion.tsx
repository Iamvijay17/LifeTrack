import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, Easing, LayoutAnimation, Pressable, StyleSheet, Text, View, useWindowDimensions, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg'
import { Ionicons } from '@expo/vector-icons'
import { motion, type ModuleName } from '@lifetrack/design-tokens'
import { drawCountable, hasCountable, parseCountable } from '@lifetrack/utils'
import { useWanted } from '../hooks/useWanted'
import { haptics } from '../lib/haptics'
import { useTheme } from '../providers/ThemeProvider'
import { useAccent } from './accent'

// LifeTrack's motion kit for native, using React Native's own Animated so it needs no extra native module. Transform and opacity run on the
// native thread (useNativeDriver), so they stay smooth on mid-range Android phones even while JavaScript is busy.

const EASE_OUT = Easing.bezier(motion.easeOut[0], motion.easeOut[1], motion.easeOut[2], motion.easeOut[3])
const SPRING = { stiffness: motion.spring.stiffness, damping: motion.spring.damping, mass: 0.8, useNativeDriver: true }

let deviceReduced = false
let chosenReduced = false
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { deviceReduced = v; changed() }).catch(() => {})
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => { deviceReduced = v; changed() })
/** "Reduce motion" chosen in the app's settings (saved on the account, so a choice made on the web counts here too). */
export function setMotionPreference(reduce: boolean) { if (chosenReduced !== reduce) { chosenReduced = reduce; changed() } }
/** True when the person asked for less motion, on the device or in the app's settings. */
export const useReducedMotion = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => deviceReduced || chosenReduced)

/**
 * When a list grows or shrinks, the rows around the change glide into place and new ones fade in. Call it with the row count before rendering.
 * No delete animation on purpose: removing views mid-animation has crashed Android builds before.
 */
export function useListMotion(count: number | undefined) {
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const before = useRef(count)
  if (before.current !== count) {
    if (before.current != null && count != null && !off) {
      LayoutAnimation.configureNext({ duration: 220, create: { type: 'easeInEaseOut', property: 'opacity' }, update: { type: 'easeInEaseOut' } })
    }
    before.current = count
  }
}

// Cards that appear in the same commit take turns: each takes the next slot, and the count starts over once they have all mounted.
let slot = 0
let slotTimer: ReturnType<typeof setTimeout> | undefined
function nextSlot() {
  slotTimer ??= setTimeout(() => { slot = 0; slotTimer = undefined }, 0)
  return Math.min(slot++, 6)
}
/** The style that makes a card rise in when it first appears, after the ones above it. Spread it into an animated view's style. */
export function useEntrance() {
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const v = useRef(new Animated.Value(off ? 1 : 0)).current
  useEffect(() => {
    if (off) { v.setValue(1); return }
    Animated.timing(v, { toValue: 1, duration: motion.slow, delay: nextSlot() * 45, easing: EASE_OUT, useNativeDriver: true }).start()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- plays once, when it appears
  return useMemo(() => ({ opacity: v, translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }), [v])
}

/** Fades and rises in once, when it first appears. */
export function FadeIn({ children, delay = 0, y = 10, style }: { children: ReactNode; delay?: number; y?: number; style?: StyleProp<ViewStyle> }) {
  const off = useReducedMotion()
  const v = useRef(new Animated.Value(off ? 1 : 0)).current
  useEffect(() => {
    if (off) { v.setValue(1); return }
    Animated.timing(v, { toValue: 1, duration: motion.slow, delay, easing: EASE_OUT, useNativeDriver: true }).start()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- plays once, when it appears
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [y, 0] }) }] }]}>{children}</Animated.View>
}

/** A drawing that grows into place: `from="bottom"` for bars that rise off their axis, `from="centre"` for round things. */
export function GrowIn({ children, from = 'bottom', style }: { children: ReactNode; from?: 'bottom' | 'centre'; style?: StyleProp<ViewStyle> }) {
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const v = useRef(new Animated.Value(off ? 1 : 0)).current
  useEffect(() => {
    if (off) { v.setValue(1); return }
    Animated.timing(v, { toValue: 1, duration: 600, delay: 80, easing: EASE_OUT, useNativeDriver: true }).start()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- plays once, when it appears
  const scale = v.interpolate({ inputRange: [0, 1], outputRange: [from === 'bottom' ? 0 : 0.7, 1] })
  const move = from === 'bottom' ? { transformOrigin: 'bottom' as const, transform: [{ scaleY: scale }] } : { transform: [{ scale }, { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }) }] }
  return <Animated.View style={[style, { opacity: v.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }) }, move]}>{children}</Animated.View>
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
/** A Pressable that gives under the finger. */
export function PressableScale({ scaleTo = 0.97, style, enter, children, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style' | 'children'> & { scaleTo?: number; style?: StyleProp<ViewStyle>; enter?: ReturnType<typeof useEntrance>; children?: ReactNode }) {
  const v = useRef(new Animated.Value(1)).current
  const to = (toValue: number) => Animated.spring(v, { toValue, ...SPRING }).start()
  return (
    <AnimatedPressable {...props}
      onPressIn={(e) => { to(scaleTo); onPressIn?.(e) }}
      onPressOut={(e) => { to(1); onPressOut?.(e) }}
      style={[style, enter ? { opacity: enter.opacity, transform: [{ translateY: enter.translateY }, { scale: v }] } : { transform: [{ scale: v }] }]}>
      {children}
    </AnimatedPressable>
  )
}

const FRAME_MS = 50 // 20 updates a second: counting reads as smooth, and several tiles at once don't load the JavaScript thread.
/** A value that counts up when it appears and when it changes, landing on exactly the given text ("₹12,345", "2h 30m", "3/5"). */
export function AnimatedNumber({ value, style }: { value: string | number; style?: StyleProp<TextStyle> }) {
  const text = String(value ?? '')
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const [shown, setShown] = useState(text)
  const prev = useRef<string | null>(null)
  useEffect(() => {
    const parts = parseCountable(text)
    const from = prev.current == null ? null : parseCountable(prev.current)
    const same = prev.current === text
    prev.current = text
    if (same || off || !hasCountable(parts)) { setShown(text); return }
    const started = Date.now()
    setShown(drawCountable(parts, from, 0))
    const id = setInterval(() => {
      const t = Math.min(1, (Date.now() - started) / motion.count)
      setShown(t >= 1 ? text : drawCountable(parts, from, 1 - (1 - t) ** 3))
      if (t >= 1) clearInterval(id)
    }, FRAME_MS)
    return () => clearInterval(id)
  }, [text, off])
  return <Text style={[{ fontVariant: ['tabular-nums'] }, style]}>{shown}</Text>
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle)
/** Circular progress in the module's colour. `value` is 0-100, or null when there is nothing to measure yet. */
export function ProgressRing({ value, size = 112, stroke = 10, colors: tint, label, children, module }: { value: number | null; size?: number; stroke?: number; colors?: [string, string]; label?: string; children?: ReactNode; module?: ModuleName }) {
  const { colors } = useTheme()
  const accent = useAccent(module)
  const [from, to] = tint ?? [accent.from, accent.to]
  const off = useReducedMotion()
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const pct = value == null ? 0 : Math.max(0, Math.min(100, value))
  const v = useRef(new Animated.Value(off ? pct : 0)).current
  useEffect(() => {
    if (off) { v.setValue(pct); return }
    // Stroke offset is a property of the SVG, which the native driver can't reach.
    Animated.timing(v, { toValue: pct, duration: 900, easing: EASE_OUT, useNativeDriver: false }).start()
  }, [pct, off, v])
  return (
    <View accessible={!!label} accessibilityRole={label ? 'progressbar' : undefined} accessibilityLabel={label} accessibilityValue={label && value != null ? { min: 0, max: 100, now: Math.round(pct) } : undefined} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Defs><LinearGradient id="ring" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={from} /><Stop offset="1" stopColor={to} /></LinearGradient></Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.muted} strokeWidth={stroke} fill="none" />
        {value != null && pct > 0 ? <AnimatedCircle cx={size / 2} cy={size / 2} r={r} stroke="url(#ring)" strokeWidth={stroke} strokeLinecap="round" fill="none" strokeDasharray={c} strokeDashoffset={v.interpolate({ inputRange: [0, 100], outputRange: [c, 0] })} /> : null}
      </Svg>
      {children ? <View style={{ position: 'absolute', alignItems: 'center' }}>{children}</View> : null}
    </View>
  )
}

/** A gradient that fills its parent. */
export function Gradient({ from, to, style }: { from: string; to: string; style?: StyleProp<ViewStyle> }) {
  // Measure and draw in real pixels. Percentage-sized SVG gradients on Android paint a box that stops short of the parent's edges, so a button
  // showed its solid background in one colour and the gradient in another. userSpaceOnUse + pixel sizes fills the parent exactly.
  const [size, setSize] = useState({ w: 0, h: 0 })
  const { w, h } = size
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}
      onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setSize((p) => (Math.abs(p.w - width) < 0.5 && Math.abs(p.h - height) < 0.5 ? p : { w: width, h: height })) }}>
      {w > 0 && h > 0 ? (
        <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
          <Defs><LinearGradient id="fill" gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={w} y2={h}><Stop offset="0" stopColor={from} /><Stop offset="1" stopColor={to} /></LinearGradient></Defs>
          <Rect x={0} y={0} width={w} height={h} fill="url(#fill)" />
        </Svg>
      ) : null}
    </View>
  )
}

type IconName = React.ComponentProps<typeof Ionicons>['name']
/** A module's icon on its gradient tile. */
export function IconTile({ name, size = 40, module, soft }: { name: IconName; size?: number; module?: ModuleName; soft?: boolean }) {
  const a = useAccent(module)
  return (
    // Only a picture: without the last two, TalkBack reads a row as ", Search".
    <View style={{ width: size, height: size, borderRadius: size * 0.3, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: soft ? a.from + '24' : undefined }}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {soft ? null : <Gradient from={a.from} to={a.to} />}
      <Ionicons name={name} size={size * 0.5} color={soft ? a.text : '#FFFFFF'} />
    </View>
  )
}

/** The feature card at the top of a screen, lit from two corners by the module's colour. */
export function Hero({ children, module, style }: { children: ReactNode; module?: ModuleName; style?: StyleProp<ViewStyle> }) {
  const { colors, radius } = useTheme()
  const a = useAccent(module)
  // Measure the card and draw the glow in real pixels. Percentage-sized SVG gradients on Android render as a hard-edged box that stops short
  // of the card's edges, so the gradients are userSpaceOnUse circles centred on the card's corners and clipped by the card itself.
  const [size, setSize] = useState({ w: 0, h: 0 })
  const { w, h } = size
  const reach = Math.max(w, h)
  const enter = useEntrance()
  return (
    <Animated.View
      onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setSize((p) => (Math.abs(p.w - width) < 0.5 && Math.abs(p.h - height) < 0.5 ? p : { w: width, h: height })) }}
      style={[{ backgroundColor: colors.card, borderRadius: radius.xxl, borderWidth: 1, borderColor: colors.border, padding: 18, overflow: 'hidden' }, style, { opacity: enter.opacity, transform: [{ translateY: enter.translateY }] }]}>
      {w > 0 && h > 0 ? (
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
          <Defs>
            <RadialGradient id="heroGlowA" gradientUnits="userSpaceOnUse" cx={w * 0.1} cy={0} r={reach * 0.75}>
              <Stop offset="0" stopColor={a.from} stopOpacity={0.22} /><Stop offset="0.5" stopColor={a.from} stopOpacity={0.07} /><Stop offset="1" stopColor={a.from} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="heroGlowB" gradientUnits="userSpaceOnUse" cx={w * 0.95} cy={h} r={reach * 0.7}>
              <Stop offset="0" stopColor={a.to} stopOpacity={0.16} /><Stop offset="0.5" stopColor={a.to} stopOpacity={0.05} /><Stop offset="1" stopColor={a.to} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={w} height={h} fill="url(#heroGlowA)" />
          <Rect x={0} y={0} width={w} height={h} fill="url(#heroGlowB)" />
        </Svg>
      ) : null}
      {children}
    </Animated.View>
  )
}

/** The check-off circle. Springs when ticked, with a little tap on the device. `onPress` gives the save back: the tick shows while it runs, and goes back if it fails. */
export function CheckCircle({ done: stored, onPress, label, color, size = 26, disabled }: { done: boolean; onPress: () => unknown; label: string; color?: string; size?: number; disabled?: boolean }) {
  const { colors } = useTheme()
  const [done, want, saving] = useWanted(stored)
  const a = useAccent()
  const tint = color ?? a.from
  const v = useRef(new Animated.Value(done ? 1 : 0)).current
  useEffect(() => { Animated.spring(v, { toValue: done ? 1 : 0, stiffness: 520, damping: 18, mass: 0.8, useNativeDriver: true }).start() }, [done, v])
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const [burst, setBurst] = useState(0)
  return (
    <PressableScale accessibilityRole="checkbox" accessibilityState={{ checked: done, disabled: !!disabled }} accessibilityLabel={label} disabled={disabled} hitSlop={8} scaleTo={0.88}
      onPress={() => { if (saving) return; if (!done) { haptics.success(); if (!off) setBurst((b) => b + 1) } else haptics.tap(); want(!done, onPress()) }}
      style={{ minWidth: Math.max(44, size), minHeight: Math.max(44, size), alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.6 : 1 }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color ?? (done ? tint : colors.mutedForeground), alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: tint, opacity: v, transform: [{ scale: v }] }} />
        <Animated.View style={{ opacity: v, transform: [{ scale: v }] }}><Ionicons name="checkmark" size={size * 0.68} color="#FFFFFF" /></Animated.View>
        {burst ? <Sparks key={burst} size={size} color={tint} onDone={() => setBurst(0)} /> : null}
      </View>
    </PressableScale>
  )
}

const SPARKS = 8
/** A ring and eight sparks flying out of a check that was just ticked. Mounted for half a second, then gone. */
function Sparks({ size, color, onDone }: { size: number; color: string; onDone: () => void }) {
  const t = useRef(new Animated.Value(0)).current
  useEffect(() => { Animated.timing(t, { toValue: 1, duration: 480, easing: EASE_OUT, useNativeDriver: true }).start(onDone) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- plays once, when it appears
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }), transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 2] }) }] }} />
      {Array.from({ length: SPARKS }, (_, i) => {
        const a = (i / SPARKS) * Math.PI * 2 - Math.PI / 2
        const far = size * (i % 2 ? 0.85 : 1.15)
        return (
          <Animated.View key={i} style={{ position: 'absolute', width: 5, height: 5, borderRadius: 3, backgroundColor: color, opacity: t.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 1, 0] }), transform: [
            { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [Math.cos(a) * size * 0.4, Math.cos(a) * far] }) },
            { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [Math.sin(a) * size * 0.4, Math.sin(a) * far] }) },
          ] }} />
        )
      })}
    </View>
  )
}

/** Text with a line that draws itself through each of its lines when the thing is finished. */
export function StrikeText({ done, style, containerStyle, numberOfLines = 1, children }: { done: boolean; style?: StyleProp<TextStyle>; containerStyle?: StyleProp<ViewStyle>; numberOfLines?: number; children: string }) {
  const off = useReducedMotion() || process.env.NODE_ENV === 'test'
  const [lines, setLines] = useState<{ x: number; y: number; width: number; height: number }[]>([])
  const v = useRef(new Animated.Value(done ? 1 : 0)).current
  useEffect(() => {
    if (off) { v.setValue(done ? 1 : 0); return }
    Animated.timing(v, { toValue: done ? 1 : 0, duration: 260, easing: EASE_OUT, useNativeDriver: true }).start()
  }, [done, off, v])
  const color = StyleSheet.flatten(style)?.color
  return (
    <View style={containerStyle}>
      <Text numberOfLines={numberOfLines} onTextLayout={(e) => setLines(e.nativeEvent.lines.slice(0, numberOfLines))} style={style}>{children}</Text>
      {lines.map((l, i) => (
        // Scaling happens around the middle, so each line is shifted back by the missing half to grow from the left.
        <Animated.View key={i} pointerEvents="none" style={{ position: 'absolute', left: l.x, top: l.y + l.height / 2, width: l.width, height: 1.5, backgroundColor: color, opacity: v, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-l.width / 2, 0] }) }, { scaleX: v }] }} />
      ))}
    </View>
  )
}

/** A soft loading placeholder that breathes. */
export function Skeleton({ height = 16, width = '100%', radius = 8, style }: { height?: number; width?: number | `${number}%`; radius?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme()
  const off = useReducedMotion()
  const v = useRef(new Animated.Value(0.5)).current
  useEffect(() => {
    if (off) return
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.5, duration: 700, useNativeDriver: true }),
    ]))
    loop.start()
    return () => loop.stop()
  }, [off, v])
  return <Animated.View style={[{ height, width, borderRadius: radius, backgroundColor: colors.muted, opacity: v }, style]} />
}

const PIECES = 36
const CONFETTI = ['#8B5CF6', '#6366F1', '#22C55E', '#F59E0B', '#EC4899', '#38BDF8', '#FAFAFA']
/** Confetti for real achievements. `fire()` to burst, `fire('🔥 30d streak')` to name it; render `node` once at the top of the screen. */
export function useConfetti() {
  const off = useReducedMotion()
  const { width, height } = useWindowDimensions()
  const [shot, setShot] = useState<{ n: number; badge?: string } | null>(null)
  const node = shot ? <ConfettiBurst key={shot.n} badge={shot.badge} width={width} height={height} onDone={() => setShot(null)} /> : null
  return { node, fire: (badge?: string) => { haptics.success(); if (!off) setShot((s) => ({ n: (s?.n ?? 0) + 1, badge })) } }
}
function ConfettiBurst({ width, height, badge, onDone }: { width: number; height: number; badge?: string; onDone: () => void }) {
  const { colors } = useTheme()
  const t = useRef(new Animated.Value(0)).current
  const pieces = useRef(Array.from({ length: PIECES }, (_, i) => ({
    x: width / 2 + (Math.random() - 0.5) * width * 0.9,
    rise: 60 + Math.random() * 160,
    fall: height * (0.4 + Math.random() * 0.45),
    size: 5 + Math.random() * 5,
    spin: `${(Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 540)}deg`,
    color: CONFETTI[i % CONFETTI.length],
  }))).current
  useEffect(() => { Animated.timing(t, { toValue: 1, duration: 1500, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(onDone) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- plays once, when it appears
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      {pieces.map((p, i) => (
        <Animated.View key={i} style={{
          position: 'absolute', left: p.x, top: height * 0.3, width: p.size, height: p.size / 2, backgroundColor: p.color,
          opacity: t.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] }),
          transform: [
            { translateY: t.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, -p.rise, p.fall] }) },
            { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', p.spin] }) },
          ],
        }} />
      ))}
      {badge ? (
        <Animated.View style={{
          position: 'absolute', top: height * 0.34, alignSelf: 'center', paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
          opacity: t.interpolate({ inputRange: [0, 0.12, 0.8, 1], outputRange: [0, 1, 1, 0] }),
          transform: [{ scale: t.interpolate({ inputRange: [0, 0.14, 0.24, 1], outputRange: [0.5, 1.1, 1, 1] }) }],
        }}>
          <Text style={{ color: colors.foreground, fontSize: 22, fontWeight: '700' }}>{badge}</Text>
        </Animated.View>
      ) : null}
    </View>
  )
}
