import { ScrollView } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { UpdateScreenBody } from '../../../src/features/appUpdate/UpdateScreen'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'

/** App updates: compare this app with the newest GitHub release and install it (Android APK). */
export default function AppUpdate() {
  const { colors } = useTheme()
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <ModuleHeader title="App updates" />
        <UpdateScreenBody />
      </ScrollView>
    </SafeAreaView>
  )
}
