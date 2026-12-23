import { useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fmtDateTime } from '@lifetrack/utils'
import { store } from '../data/client'
import { savedCopy } from '../data/savedCopyDevice'
import { useSettings } from '../hooks/useSettings'
import { useTheme } from '../providers/ThemeProvider'

/** One line under the app while the server cannot be reached and what is on screen is the copy saved on this phone. */
export function SavedCopyNotice() {
  const since = useSyncExternalStore(savedCopy.subscribe, savedCopy.offlineSince)
  return since === null ? null : <Notice since={since} />
}

function Notice({ since }: { since: number }) {
  const { colors } = useTheme()
  const { settings } = useSettings()
  const { bottom } = useSafeAreaInsets()
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Tries to load the latest data" onPress={() => { void store.refetchLoaded() }}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 + bottom, backgroundColor: colors.muted }}>
      <Text style={{ color: colors.foreground, fontSize: 13, textAlign: 'center' }}>
        Can’t reach the server. Showing data saved {fmtDateTime(new Date(since).toISOString(), settings.timezone)}. Tap to try again.
      </Text>
    </Pressable>
  )
}
