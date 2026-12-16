import { Switch, Text, View } from 'react-native'
import { useTheme } from '../../providers/ThemeProvider'
import { Button, Card, Txt } from '../../ui'
import { bannerActions, useBannerState } from './state'
import { showSmartToast } from './SmartToast'

/**
 * What the banner at the top of each tab may talk about. Switching announcements off hides product news and offers (never a maintenance notice, a
 * deadline or anything about your own data); switching tips off hides one-time hints. Saved on the account, so the web app follows it.
 */
export function BannerPreferencesCard() {
  const { colors } = useTheme()
  const state = useBannerState()
  const dismissed = Object.keys(state.dismissed).length
  const skipped = (Object.values(state.skipped) as { on: boolean }[]).filter((s) => s.on).length
  const row = (title: string, desc: string, value: boolean, onChange: (v: boolean) => void) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.foreground, fontSize: 16 }}>{title}</Text>
        <Txt variant="small" muted>{desc}</Txt>
      </View>
      <Switch accessibilityLabel={title} value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  )
  return (
    <Card>
      <Txt variant="heading">Announcements & tips</Txt>
      {row('Product news and offers', 'New features, seasonal messages and offers. Maintenance notices and anything about your own data always show.', state.prefs.promotions, (v) => bannerActions.prefs({ promotions: v }))}
      {row('Tips and hints', 'Short one-time hints next to a button the first time it matters.', state.prefs.tips, (v) => bannerActions.prefs({ tips: v }))}
      <Txt variant="small" muted>{`${dismissed} dismissed banners and ${skipped} skipped setup ${skipped === 1 ? 'detail' : 'details'} can be offered again.`}</Txt>
      <Button title="Show dismissed banners again" variant="ghost" disabled={!dismissed && !skipped} onPress={() => { bannerActions.showAgain(); showSmartToast({ id: 'show-again', tone: 'success', title: 'Dismissed banners will show again' }) }} />
    </Card>
  )
}
