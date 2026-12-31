import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { MODULES } from '../../../src/lib/modules'
import { useToTop } from '../../../src/lib/toTop'
import { useAuth } from '../../../src/providers/AuthProvider'
import { moduleForSegment } from '../../../src/ui/accent'
import { IconTile } from '../../../src/ui/motion'
import { Button, Card, Screen, Txt } from '../../../src/ui'
import { useOptionalAppUpdate } from '../../../src/features/appUpdate/AppUpdateProvider'
import { Badge } from '../../../src/ui/controls'
import { BannerSlot } from '../../../src/features/smart/BannerSlot'
import { askAndSignOut } from '../../../src/features/sync/leaving'

export default function More() {
  const router = useRouter()
  const { email, session } = useAuth()
  const update = useOptionalAppUpdate()
  const page = useToTop('more')
  return (
    <Screen scrollRef={page}>
      <BannerSlot />
      <Txt variant="title">More</Txt>
      {MODULES.map((m) => (
        <Card key={m.slug} onPress={() => router.push(m.href as never)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconTile name={m.icon} size={38} module={moduleForSegment(m.slug)} />
            <Txt>{m.title}</Txt>
          </View>
        </Card>
      ))}
      <Card onPress={() => router.push('/module/settings')}><Txt variant="heading">Settings</Txt><Txt variant="small" muted>Profile, preferences, score weights, account</Txt></Card>
      <Card onPress={() => router.push('/module/security')}><Txt variant="heading">Security &amp; Privacy</Txt><Txt variant="small" muted>App lock, fingerprint and face unlock, where you're signed in</Txt></Card>
      {update?.supported && !(update.state.phase === 'error' && update.state.kind === 'not_admin') ? (
        <Card onPress={() => router.push('/module/app-update' as never)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Txt variant="heading">App updates</Txt>
            {update.state.phase === 'available' || update.state.phase === 'downloading' || update.state.phase === 'ready' ? <Badge tone="primary">Update available</Badge> : null}
          </View>
          <Txt variant="small" muted>Version {update.installedVersion || 'unknown'} · check for a new version</Txt>
        </Card>
      ) : null}
      <Card onPress={() => router.push('/help')}><Txt variant="heading">Help &amp; Support</Txt><Txt variant="small" muted>Getting around, your data, and common questions</Txt></Card>
      <Card onPress={() => router.push('/sync-check')}><Txt variant="heading">Account &amp; sync check</Txt><Txt variant="small" muted>{email}</Txt></Card>
      <Button title="Sign out" variant="ghost" onPress={() => { void askAndSignOut(session?.user?.id) }} />
    </Screen>
  )
}
