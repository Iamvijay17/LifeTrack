import { useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fmtDateTime } from '@lifetrack/utils'
import { store } from '../data/client'
import { FreshOnly } from '../data/freshOnly'
import { savedCopy } from '../data/savedCopyDevice'
import { useSettings } from '../hooks/useSettings'
import { useTheme } from '../providers/ThemeProvider'

/** When the copy on screen was saved, while the server cannot be reached; null otherwise. */
export const useOfflineSince = () => useSyncExternalStore(savedCopy.subscribe, savedCopy.offlineSince)

/** One line under the app while the server cannot be reached and Home shows the copy saved on this phone. */
export function SavedCopyNotice() {
  const since = useOfflineSince()
  return since === null ? null : <FreshOnly.Provider value={false}><Notice since={since} /></FreshOnly.Provider>
}

function Notice({ since }: { since: number }) {
  const { colors } = useTheme()
  const { settings } = useSettings()
  const { bottom } = useSafeAreaInsets()
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Tries to load the latest data" onPress={() => { void store.refetchLoaded() }}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 + bottom, backgroundColor: colors.muted }}>
      <Text style={{ color: colors.foreground, fontSize: 13, textAlign: 'center' }}>
        Can’t reach the server. Home shows data saved {fmtDateTime(new Date(since).toISOString(), settings.timezone)}. Tap to try again.
      </Text>
    </Pressable>
  )
}
