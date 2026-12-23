import { ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useSettings } from '../../../src/hooks/useSettings'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ProfileCompletionCard } from '../../../src/features/smart/ProfileCompletionCard'
import { AccountSection, AppearanceSection, FocusSection, PreferencesSection, ProfileSection, ScoreWeightsSection } from '../../../src/features/settings/parts'
import { HealthConnectCard } from '../../../src/features/healthconnect/parts'
import { useAuth } from '../../../src/providers/AuthProvider'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { DataGate } from '../../../src/ui/controls'

export default function Settings() {
  const { colors } = useTheme()
  const { error, settings } = useSettings()
  const { session } = useAuth()
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <ModuleHeader title="Settings" />
        <DataGate loading={false} error={error} onRetry={() => {}}>
          <ProfileCompletionCard /><ProfileSection /><AppearanceSection /><PreferencesSection /><ScoreWeightsSection /><FocusSection /><HealthConnectCard userId={session?.user?.id ?? null} tz={settings.timezone} /><AccountSection />
        </DataGate>
      </ScrollView>
    </SafeAreaView>
  )
}
