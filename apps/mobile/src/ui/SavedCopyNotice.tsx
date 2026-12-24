import { useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fmtDateTime } from '@lifetrack/utils'
import { queryClient, store } from '../data/client'
import { staleSince } from '../data/lostConnection'
import { FreshOnly } from '../data/freshOnly'
import { savedCopy } from '../data/savedCopyDevice'
import { useSettings } from '../hooks/useSettings'
import { useTheme } from '../providers/ThemeProvider'

// An answer, a failure, or a screen that starts or stops using a table. Not 'added': that happens while a screen is being drawn, when nothing else may be updated.
const CHANGES = ['updated', 'removed', 'observerAdded', 'observerRemoved']
const onCache = (cb: () => void) => queryClient.getQueryCache().subscribe((e) => { if (CHANGES.includes(e.type)) cb() })
const loadedSince = () => staleSince(queryClient)
/**
 * Whether older data is on screen because the server cannot be reached: the copy saved on this phone, which only Home shows, or what was loaded before the
 * connection went. Null otherwise.
 */
export function useOfflineSince(): { saved: number | null; loaded: number | null } | null {
  const saved = useSyncExternalStore(savedCopy.subscribe, savedCopy.offlineSince)
  const loaded = useSyncExternalStore(onCache, loadedSince)
  return saved === null && loaded === null ? null : { saved, loaded }
}

/** One line under the app while the server cannot be reached and older data is on screen. */
export function SavedCopyNotice() {
  const since = useOfflineSince()
  return since === null ? null : <FreshOnly.Provider value={false}><Notice {...since} /></FreshOnly.Provider>
}

function Notice({ saved, loaded }: { saved: number | null; loaded: number | null }) {
  const { colors } = useTheme()
  const { settings } = useSettings()
  const { bottom } = useSafeAreaInsets()
  const at = (ms: number) => fmtDateTime(new Date(ms).toISOString(), settings.timezone)
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Tries to load the latest data" onPress={() => { void store.refetchLoaded() }}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 + bottom, backgroundColor: colors.muted }}>
      <Text style={{ color: colors.foreground, fontSize: 13, textAlign: 'center' }}>
        Can’t reach the server. {saved !== null ? `Home shows data saved ${at(saved)}` : `Showing what was loaded ${at(loaded!)}`}. Tap to try again.
      </Text>
    </Pressable>
  )
}
