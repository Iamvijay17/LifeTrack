import { Pressable, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { compareVersions } from '@lifetrack/core/banners'
import { pendingRelease, releaseNotes } from '@lifetrack/core/whatsNew'
import { webLinkToRoute } from '../../lib/deepLinks'
import { useAuth } from '../../providers/AuthProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { Button } from '../../ui'
import { appVersion } from './useBannerSource'
import { accountAgeMs, bannerActions, closeSmartModal, useBannerState, useOverlaySlot, useSmartModal } from './state'
import { iconFor } from './visuals'

/**
 * The release notes for the newest version this app contains, shown once (and never again for that version): by itself a moment after the app opens,
 * as a passive sheet that any sheet the person opens takes the slot from, or on request from an announcement's button.
 */
export function WhatsNewSheet({ now = () => Date.now() }: { now?: () => number }) {
  const { colors, radius } = useTheme()
  const router = useRouter()
  const { session } = useAuth()
  const state = useBannerState()
  const modal = useSmartModal()
  const version = appVersion()
  const asked = modal?.modal === 'whats-new'
  const automatic = (pendingRelease as (...a: unknown[]) => any)(state, { appVersion: version, platform: 'mobile', accountAgeMs: accountAgeMs(session?.user as any, now()), onboardingStatus: 'done' })
  const requested = asked ? releaseNotes().find((e: any) => compareVersions(e.version, version) <= 0 && (!e.platforms || e.platforms.includes('mobile'))) : null
  const entry = asked ? requested : automatic
  const granted = useOverlaySlot('whats-new', !!entry, { passive: !asked, priority: 10 })
  if (!granted || !entry) return null
  const close = () => { bannerActions.releaseSeen(entry.version); closeSmartModal() }
  return (
    <Sheet visible title={`What’s new · ${entry.title}`} onClose={close} footer={<Button title="Got it" onPress={close} />}>
      <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>Version {entry.version}</Text>
      {entry.highlights.map((h: any) => (
        <View key={h.title} style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: colors.muted, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={iconFor(h.icon)} size={18} color={colors.primary} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: colors.foreground, fontWeight: '600' }}>{h.title}</Text>
            <Text style={{ color: colors.mutedForeground, fontSize: 14, lineHeight: 20 }}>{h.body}</Text>
            {h.to ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Take me to ${h.title}`} onPress={() => { close(); router.push(webLinkToRoute(h.to) as never) }} style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={{ color: colors.primary, fontWeight: '600' }}>Take me there</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ))}
    </Sheet>
  )
}
