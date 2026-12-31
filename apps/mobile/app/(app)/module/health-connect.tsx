import { useState } from 'react'
import { Platform, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { toAppError } from '@lifetrack/data'
import { FIRST_IMPORT_DAYS, IMPORT_TYPES, importSummary } from '@lifetrack/core/healthImport'
import { fmtDateTime, fmtDay } from '@lifetrack/utils'
import { healthConnect } from '../../../src/features/healthconnect'
import { useHealthConnectStatus } from '../../../src/features/healthconnect/parts'
import { healthConnectMessage, type ImportType, type SyncResult } from '../../../src/features/healthconnect/service'
import { useHealthAccount } from '../../../src/features/healthconnect/useHealthAccount'
import { openLink } from '../../../src/lib/openLink'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { confirm } from '../../../src/ui/confirm'
import { Badge } from '../../../src/ui/controls'
import { Button, Card, Txt } from '../../../src/ui'

const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/+$/, '')
const FIELD_LABEL: Record<string, string> = { steps: 'steps', sleep: 'sleep', weight: 'weight' }
const SKIPPED: Record<string, string> = {
  locked: 'Sleep & Health is locked. Unlock it, then sync again.',
  unavailable: 'Health Connect is not available right now.',
  no_permission: 'Health Connect no longer lets LifeTrack read your data. Allow it again below.',
}
const describe = (r: SyncResult) => (r.status === 'done' ? `Synced. ${importSummary(r.last.counts)}.` : (SKIPPED[r.reason] ?? null))

export default function HealthConnectScreen() {
  const { colors } = useTheme()
  const { account, locked } = useHealthAccount()
  const { status, refresh } = useHealthConnectStatus(account?.userId ?? null)
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  /** Runs one action at a time; problems are shown on the screen, where the way to fix them is. */
  const act = (kind: NonNullable<typeof busy>, fn: () => Promise<string | null>) => async () => {
    if (busy || !account) return
    setBusy(kind); setMessage(null)
    try { setMessage(await fn()) } catch (e) { setMessage(healthConnectMessage(e) ?? toAppError(e).message) } finally { setBusy(null); refresh().catch(() => {}) }
  }
  const syncNow = async () => describe(await healthConnect.sync(account!, { force: true }))
  const connect = act('connect', async () => {
    const granted = await healthConnect.connect(account!.userId)
    return granted.length ? syncNow() : 'Nothing was allowed, so nothing is imported. If Android no longer asks, open Health Connect settings, choose App permissions, then LifeTrack.'
  })
  const sync = act('sync', syncNow)
  const disconnect = act('disconnect', async () => {
    if (!(await confirm('Disconnect Health Connect?', 'LifeTrack stops importing and gives its permissions back. Values already imported stay in your health log.', 'Disconnect'))) return null
    await healthConnect.disconnect(account!.userId)
    return 'Disconnected.'
  })
  const openSettings = () => { try { healthConnect.openSettings() } catch { setMessage('Health Connect settings could not be opened. Look for Health Connect in your phone’s settings.') } }

  const body = () => {
    if (Platform.OS !== 'android' || status?.availability === 'unsupported')
      return <Card><Txt variant="heading">Not available on this phone</Txt><Txt muted>Health Connect works on Android 9 and later.</Txt></Card>
    if (locked) return <Card><Txt variant="heading">Sleep & Health is locked</Txt><Txt muted>Nothing is imported while it is locked.</Txt></Card>
    if (!status) return <Txt muted>Checking Health Connect…</Txt>
    if (status.availability === 'install')
      return (
        <Card>
          <Txt variant="heading">Install or update Health Connect</Txt>
          <Txt muted>Health Connect is a free app from Google that your watch and health apps share data through. This phone does not have a current version.</Txt>
          <Button title="Open Google Play" onPress={() => { healthConnect.openStore().catch(() => setMessage('Google Play could not be opened.')) }} />
        </Card>
      )
    const missing = status.granted.length < IMPORT_TYPES.length
    const kept = status.last?.kept ?? []
    return (
      <>
        <Card>
          <Txt variant="heading">{status.connected ? (status.granted.length ? 'Connected' : 'Permission needed') : 'Not connected'}</Txt>
          <Txt muted>{!status.connected ? `LifeTrack can read your steps, sleep and weight and add them to Sleep & Health. You choose which. It starts with the last ${FIRST_IMPORT_DAYS} days.`
            : !status.granted.length ? 'Health Connect no longer lets LifeTrack read your data, so nothing is imported. Your health log is unchanged.'
            : status.last ? `Last sync ${fmtDateTime(status.last.at, account?.tz)}: ${importSummary(status.last.counts)}.` : 'Not synced yet.'}</Txt>
          {IMPORT_TYPES.map((t) => (
            <View key={t.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
              <View style={{ flex: 1 }}><Txt>{t.label}</Txt><Txt variant="small" muted>{t.detail}</Txt></View>
              {status.connected ? <Badge tone={status.granted.includes(t.key as ImportType) ? 'success' : 'neutral'}>{status.granted.includes(t.key as ImportType) ? 'Allowed' : 'Not allowed'}</Badge> : null}
            </View>
          ))}
          <View style={{ gap: 8, marginTop: 8 }}>
            {status.connected && status.granted.length ? <Button title="Sync now" onPress={sync} loading={busy === 'sync'} disabled={!!busy} /> : null}
            {!status.connected ? <Button title="Connect" onPress={connect} loading={busy === 'connect'} disabled={!!busy} /> : null}
            {status.connected && missing ? <Button title={status.granted.length ? 'Allow more' : 'Allow access'} variant={status.granted.length ? 'ghost' : 'primary'} onPress={connect} loading={busy === 'connect'} disabled={!!busy} /> : null}
            <Button title="Health Connect settings" variant="ghost" onPress={openSettings} />
            {status.connected ? <Button title="Disconnect" variant="ghost" onPress={disconnect} loading={busy === 'disconnect'} disabled={!!busy} /> : null}
          </View>
        </Card>
        {status.connected && kept.length ? (
          <Card>
            <Txt variant="heading">Your own values were kept</Txt>
            <Txt variant="small" muted>Health Connect had something different for these days. What you entered stays.</Txt>
            {kept.slice(0, 5).map((k) => <Txt key={`${k.date}-${k.field}`} variant="small">{fmtDay(k.date)}: {FIELD_LABEL[k.field]}</Txt>)}
            {kept.length > 5 ? <Txt variant="small" muted>and {kept.length - 5} more</Txt> : null}
          </Card>
        ) : null}
        <Card>
          <Txt variant="heading">How it works</Txt>
          <Txt variant="small" muted>LifeTrack imports when you open the app, at most every half hour, and when you tap Sync now. It only reads; it never writes to Health Connect.</Txt>
          <Txt variant="small" muted>Only empty values are filled in. Anything you type, change or clear yourself stays that way, and a day or nap you delete is not imported again.</Txt>
          <Txt variant="small" muted>If several apps count your steps, Health Connect avoids counting them twice. You can set which app comes first in its settings.</Txt>
          <Txt variant="small" muted>Imported values are saved to your LifeTrack account, like the ones you type, so you also see them on the web. They are not shared, sold or used for ads.</Txt>
          {WEB_URL ? <Button title="Privacy policy" variant="ghost" onPress={() => openLink(`${WEB_URL}/privacy`)} /> : null}
        </Card>
      </>
    )
  }
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <ModuleHeader title="Health Connect" />
        {message ? <View accessibilityLiveRegion="polite"><Card><Txt>{message}</Txt></Card></View> : null}
        {body()}
      </ScrollView>
    </SafeAreaView>
  )
}
