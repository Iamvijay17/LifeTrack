import { useEffect, useRef, useState } from 'react'
import { Animated, Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useTheme } from '../../providers/ThemeProvider'
import { useReducedMotion } from '../../ui/motion'
import { useBannerActions } from './actions'
import { bannerActions, bannerStore, useBannerFeed } from './state'
import { iconFor, toneColor } from './visuals'

const ROTATE_MS = 9000

/** One banner: icon tile, title, text, up to two buttons and a dismiss button. A critical one is announced as an alert, the rest politely. */
export function BannerCard({ banner, onAction, onDismiss }: { banner: any; onAction: (action: any, banner: any) => void; onDismiss: (banner: any) => void }) {
  const { colors, radius } = useTheme()
  const tint = toneColor(banner.severity, colors)
  const dismissable = banner.dismissible !== false
  return (
    <View
      testID="banner"
      accessible={false}
      accessibilityRole={banner.severity === 'critical' ? 'alert' : undefined}
      accessibilityLiveRegion={banner.severity === 'critical' ? 'assertive' : 'polite'}
      style={{ flexDirection: 'row', gap: 10, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: tint, backgroundColor: colors.card }}
    >
      <View style={{ width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.muted }}>
        <Ionicons name={iconFor(banner.icon)} size={20} color={tint} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: '600', fontSize: 15 }}>{banner.title}</Text>
        {banner.body ? <Text style={{ color: colors.mutedForeground, fontSize: 13, lineHeight: 18 }}>{banner.body}</Text> : null}
        {banner.primary || banner.secondary ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {banner.primary ? (
              <Pressable accessibilityRole="button" accessibilityLabel={banner.primary.label} onPress={() => onAction(banner.primary.action, banner)} style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: colors.primarySolid, justifyContent: 'center' }}>
                <Text style={{ color: colors.primaryForeground, fontWeight: '600', fontSize: 14 }}>{banner.primary.label}</Text>
              </Pressable>
            ) : null}
            {banner.secondary ? (
              <Pressable accessibilityRole="button" accessibilityLabel={banner.secondary.label} onPress={() => onAction(banner.secondary.action, banner)} style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
                <Text style={{ color: colors.mutedForeground, fontWeight: '500', fontSize: 14 }}>{banner.secondary.label}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      {dismissable ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss: ${banner.title}`} hitSlop={8} onPress={() => onDismiss(banner)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="close" size={18} color={colors.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  )
}

/** Up to three banners, one at a time: dots to jump, rotating by itself unless the person asked their phone for less motion or is touching it. */
export function BannerCarousel({ banners, onAction, onDismiss, rotateMs = ROTATE_MS }: { banners: any[]; onAction: (a: any, b: any) => void; onDismiss: (b: any) => void; rotateMs?: number }) {
  const { colors } = useTheme()
  const off = useReducedMotion()
  const [at, setAt] = useState(0)
  const [held, setHeld] = useState(false)
  const count = banners.length
  const index = Math.min(at, count - 1)
  useEffect(() => { if (at > count - 1) setAt(0) }, [at, count])
  useEffect(() => {
    if (count < 2 || off || held) return
    const t = setInterval(() => setAt((i) => (i + 1) % count), rotateMs)
    return () => clearInterval(t)
  }, [count, off, held, rotateMs])
  const banner = banners[index]
  if (!banner) return null
  return (
    <View accessibilityRole="summary" accessibilityLabel={count > 1 ? `Announcement ${index + 1} of ${count}` : 'Announcement'} onTouchStart={() => setHeld(true)} onTouchEnd={() => setHeld(false)} style={{ gap: 6 }}>
      <BannerCard key={banner.key} banner={banner} onAction={onAction} onDismiss={onDismiss} />
      {count > 1 ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 2 }}>
          {banners.map((b, i) => (
            <Pressable key={b.key} accessibilityRole="button" accessibilityLabel={`Show announcement ${i + 1} of ${count}`} accessibilityState={{ selected: i === index }} hitSlop={6} onPress={() => setAt(i)} style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: i === index ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === index ? colors.foreground : colors.border }} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  )
}

/**
 * The banner slot at the top of a tab screen. Shows what the engine chose (see useBannerSource), fades in as the choice changes, counts each banner
 * as seen once it has been on screen for a moment (what frequency limits count), and runs the buttons.
 */
export function BannerSlot() {
  const { visible } = useBannerFeed()
  const run = useBannerActions()
  const off = useReducedMotion()
  const fade = useRef(new Animated.Value(1)).current
  const signature = visible.map((b: any) => b.key).join('|')
  useEffect(() => {
    if (!visible.length) return
    const t = setTimeout(() => {
      const fresh = visible.filter((b: any) => !bannerStore.session().shown.has(b.key)).map((b: any) => b.key)
      if (!fresh.length) return
      bannerStore.markShown(fresh)
      bannerActions.impressions(fresh)
    }, 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])
  useEffect(() => {
    if (!visible.length || off) return
    fade.setValue(0)
    Animated.timing(fade, { toValue: 1, duration: 220, useNativeDriver: true }).start()
  }, [signature, off, fade]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!visible.length) return null
  return (
    <Animated.View testID="banner-slot" style={{ opacity: fade }}>
      <BannerCarousel banners={visible} onAction={run} onDismiss={bannerActions.dismiss} />
    </Animated.View>
  )
}
