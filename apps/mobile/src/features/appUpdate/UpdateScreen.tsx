import { ActivityIndicator, Linking, Switch, View } from 'react-native'
import { useTheme } from '../../providers/ThemeProvider'
import { Badge, ProgressBar } from '../../ui/controls'
import { Button, Card, Txt } from '../../ui'
import { describeState, formatLastChecked, notesPreview, releaseOf, type UpdateAction } from './core'
import { useAppUpdate } from './AppUpdateProvider'

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Txt variant="small" muted>{label}</Txt>
      <Txt variant="small">{value}</Txt>
    </View>
  )
}

/** The body of the "App updates" screen: versions, the current state with its one button, and the automatic-check switch. */
export function UpdateScreenBody({ now = Date.now() }: { now?: number }) {
  const { colors } = useTheme()
  const u = useAppUpdate()
  if (!u.supported) {
    return <Card><Txt variant="heading">Updates</Txt><Txt variant="small" muted>In-app updates are only for the Android app. On other devices, get new versions where you installed the app.</Txt></Card>
  }
  const { state } = u
  const view = describeState(state, u.installedVersion)
  const release = releaseOf(state)
  const latest = state.phase === 'upToDate' ? state.latest : release?.version ?? '—'
  const run: Record<UpdateAction, () => void> = { check: u.checkNow, download: u.download, install: u.install, retry: u.retry }
  const busy = state.phase === 'checking'
  const notes = state.phase === 'available' && release ? notesPreview(release.notes) : ''
  return (
    <>
      <Card>
        <Row label="Installed version" value={u.installedVersion || 'Unknown'} />
        <Row label="Latest version" value={latest} />
        <Row label="Last checked" value={formatLastChecked(u.prefs.lastCheckedAt, now)} />
      </Card>

      <Card>
        <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Txt variant="heading">{view.title}</Txt>
            {state.phase === 'available' ? <Badge tone="primary">New</Badge> : null}
            {state.phase === 'upToDate' ? <Badge tone="success">Latest</Badge> : null}
          </View>
          <Txt variant="small" muted={view.tone !== 'danger'} style={view.tone === 'danger' ? { color: colors.danger } : undefined}>{view.detail}</Txt>
        </View>
        {view.progress === 'indeterminate' ? <ActivityIndicator accessibilityLabel="Working" color={colors.primary} style={{ alignSelf: 'flex-start', marginTop: 8 }} /> : null}
        {typeof view.progress === 'number' ? <View style={{ marginTop: 8 }}><ProgressBar value={view.progress} label="Download progress" /></View> : null}
        {notes ? <View style={{ marginTop: 8 }}><Txt variant="small" muted>What's new</Txt><Txt variant="small">{notes}</Txt></View> : null}
        {view.action ? <View style={{ marginTop: 10 }}><Button title={view.action.label} variant={view.action.ghost ? 'ghost' : 'primary'} loading={busy} onPress={run[view.action.action]} /></View> : null}
        {release && state.phase === 'available' ? <View style={{ marginTop: 6 }}><Button title="See release page" variant="ghost" onPress={() => { Linking.openURL(release.pageUrl).catch(() => {}) }} /></View> : null}
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Txt variant="heading">Check automatically</Txt>
            <Txt variant="small" muted>Once a day when the app opens. Nothing is installed without your OK.</Txt>
          </View>
          <Switch accessibilityLabel="Check for updates automatically" value={u.prefs.autoCheck} onValueChange={u.setAutoCheck} trackColor={{ true: colors.primary }} />
        </View>
      </Card>
    </>
  )
}
