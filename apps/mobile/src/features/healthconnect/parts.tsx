import { useCallback, useEffect, useState } from 'react'
import { AppState, Platform, View } from 'react-native'
import { useRouter } from 'expo-router'
import { importSummary, importedNote } from '@lifetrack/core/healthImport'
import { fmtDateTime } from '@lifetrack/utils'
import { Badge } from '../../ui/controls'
import { Button, Card, Txt } from '../../ui'
import { healthConnect } from './index'
import type { Status } from './service'
import type { RowOf } from '../../data/rows'

/** The connection as it is now: read on mount, when the app returns to the front (permissions may have changed in Health Connect) and after each sync. */
export function useHealthConnectStatus(userId: string | null) {
  const [status, setStatus] = useState<Status | null>(null)
  const refresh = useCallback(async () => {
    if (userId) setStatus(await healthConnect.status(userId))
  }, [userId])
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const run = () => { refresh().catch(() => {}) }
    run()
    const off = healthConnect.subscribe(run)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run() })
    return () => { off(); sub.remove() }
  }, [refresh])
  return { status, refresh }
}

/** "Steps and sleep from Health Connect" under a day's values; nothing when none are imported. */
export function ImportedNote({ log }: { log: RowOf<'health_logs'> | null | undefined }) {
  const note = importedNote(log)
  return note ? <View style={{ flexDirection: 'row', marginTop: 4 }}><Badge tone="primary">{note}</Badge></View> : null
}

/** The way in from Sleep & Health and Settings. Android only: iPhones have no Health Connect. */
export function HealthConnectCard({ userId, tz }: { userId: string | null; tz: string }) {
  const router = useRouter()
  const { status } = useHealthConnectStatus(userId)
  if (Platform.OS !== 'android' || !status || status.availability === 'unsupported') return null
  const text = !status.connected ? 'Bring in steps, sleep and weight from your watch and other health apps.'
    : !status.granted.length ? 'Health Connect no longer lets LifeTrack read your data.'
    : status.last ? `Last sync ${fmtDateTime(status.last.at, tz)}: ${importSummary(status.last.counts)}.` : 'Connected. Not synced yet.'
  return (
    <Card>
      <Txt variant="heading">Health Connect</Txt>
      <Txt variant="small" muted>{text}</Txt>
      <View style={{ marginTop: 8 }}><Button title={status.connected ? 'Manage Health Connect' : 'Set up Health Connect'} variant="ghost" onPress={() => router.push('/module/health-connect' as never)} /></View>
    </Card>
  )
}
