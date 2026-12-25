import { useState, useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fmtDateTime } from '@lifetrack/utils'
import { queryClient, store } from '../data/client'
import { staleSince } from '../data/lostConnection'
import { FreshOnly } from '../data/freshOnly'
import { savedCopy } from '../data/savedCopyDevice'
import { sync } from '../data/syncDevice'
import { WaitingSheet, useSyncStatus } from '../features/sync/WaitingSheet'
import { waitingLine } from '../features/sync/words'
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
function useOfflineSince(): { saved: number | null; loaded: number | null } | null {
  const saved = useSyncExternalStore(savedCopy.subscribe, savedCopy.offlineSince)
  const loaded = useSyncExternalStore(onCache, loadedSince)
  return saved === null && loaded === null ? null : { saved, loaded }
}
/** Whether the line is there. It keeps clear of the system's navigation bar itself, so whatever is above it then does not have to. */
export function useNotice(): boolean {
  const old = useOfflineSince() !== null
  return useSyncStatus().total > 0 || old
}

/** One line under the app: changes that are not saved to the account yet, or older data on screen because the server cannot be reached. */
export function SavedCopyNotice() {
  return <FreshOnly.Provider value={false}><Notice /></FreshOnly.Provider>
}

function Notice() {
  const { settings } = useSettings()
  const since = useOfflineSince()
  const waiting = waitingLine(useSyncStatus())
  const [list, setList] = useState(false)
  const at = (ms: number) => fmtDateTime(new Date(ms).toISOString(), settings.timezone)
  const old = since && (since.saved !== null ? `Home shows data saved ${at(since.saved)}.` : `Showing what was loaded ${at(since.loaded!)}.`)
  return (
    <>
      {waiting ? <Line text={waiting} hint="Shows the changes that are not saved yet" onPress={() => setList(true)} />
        : old ? <Line text={`Can’t reach the server. ${old} Tap to try again.`} hint="Tries to load the latest data" onPress={() => { sync.tryNow(); void store.refetchLoaded() }} /> : null}
      <WaitingSheet visible={list} onClose={() => setList(false)} note={old} />
    </>
  )
}

function Line({ text, hint, onPress }: { text: string; hint: string; onPress: () => void }) {
  const { colors } = useTheme()
  const { bottom } = useSafeAreaInsets()
  return (
    <Pressable accessibilityRole="button" accessibilityHint={hint} onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 + bottom, backgroundColor: colors.muted }}>
      <Text style={{ color: colors.foreground, fontSize: 13, textAlign: 'center' }}>{text}</Text>
    </Pressable>
  )
}
