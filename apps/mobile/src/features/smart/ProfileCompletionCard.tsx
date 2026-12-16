import { useState } from 'react'
import { Text, View } from 'react-native'
import { useTheme } from '../../providers/ThemeProvider'
import { Button, Card } from '../../ui'
import { SetupChecklist } from './SetupChecklist'
import { openSmartModal } from './state'
import { useSetup } from './useSetup'

/**
 * How complete the setup is, with the next step one tap away and the whole checklist a tap below. It disappears once everything is in. Unlike a banner it
 * is always there while something is open, so skipping a banner never hides the way back.
 */
export function ProfileCompletionCard() {
  const { colors } = useTheme()
  const { completion: c, ready } = useSetup()
  const completion = c as any
  const [open, setOpen] = useState(false)
  if (!ready || completion.complete) return null
  const next = completion.open[0]
  const left = completion.total - completion.doneCount
  return (
    <Card>
      <View testID="profile-completion" style={{ gap: 10 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>Finish setting up LifeTrack · {completion.percent}%</Text>
        <Text style={{ color: colors.mutedForeground, fontSize: 14 }}>
          {next ? `${left} ${left === 1 ? 'detail' : 'details'} left. Next: ${next.label.toLowerCase()}.` : `${left} skipped ${left === 1 ? 'detail' : 'details'}. Add them any time.`}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {next ? <View style={{ flex: 1 }}><Button title="Continue" onPress={() => openSmartModal({ modal: 'missing-info', section: next.key })} /></View> : null}
          <View style={{ flex: 1 }}><Button title={open ? 'Hide checklist' : 'Checklist'} variant="ghost" onPress={() => setOpen((o) => !o)} /></View>
        </View>
        {open ? <SetupChecklist /> : null}
      </View>
    </Card>
  )
}
