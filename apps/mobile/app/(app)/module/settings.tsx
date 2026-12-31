import { useRef } from 'react'
import { ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { store } from '../../../src/data/client'
import { useSettings } from '../../../src/hooks/useSettings'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ProfileCompletionCard } from '../../../src/features/smart/ProfileCompletionCard'
import { AccountSection, AppearanceSection, FocusSection, PreferencesSection, ProfileSection, ScoreWeightsSection } from '../../../src/features/settings/parts'
import { HealthConnectCard } from '../../../src/features/healthconnect/parts'
import { useAuth } from '../../../src/providers/AuthProvider'
import { AsksBeforeLeaving } from '../../../src/ui/LeaveGuard'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { DataGate } from '../../../src/ui/controls'
import type { ScrollPage } from '../../../src/lib/toTop'

export default function SettingsPage() {
  return <AsksBeforeLeaving><Settings /></AsksBeforeLeaving>
}

function Settings() {
  const { colors } = useTheme()
  const { error, settings } = useSettings()
  const { session } = useAuth()
  const page = useRef<ScrollPage>(null)
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView ref={page} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <ModuleHeader title="Settings" />
        <DataGate loading={false} error={error} onRetry={() => { store.refetch('user_settings').catch(() => {}) }}>
          <ProfileCompletionCard /><ProfileSection /><AppearanceSection /><PreferencesSection page={page} /><ScoreWeightsSection /><FocusSection /><HealthConnectCard userId={session?.user?.id ?? null} tz={settings.timezone} /><AccountSection />
        </DataGate>
      </ScrollView>
    </SafeAreaView>
  )
}
