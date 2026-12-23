import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { Stack, useSegments } from 'expo-router'
import { FreshOnly } from '../../src/data/freshOnly'
import { useTheme } from '../../src/providers/ThemeProvider'
import { RealtimeSync } from '../../src/providers/RealtimeSync'
import { ThemeSync } from '../../src/providers/ThemeSync'
import { NotificationsBootstrap } from '../../src/features/notifications/Bootstrap'
import { QuickLogSync } from '../../src/features/quicklog/QuickLogSync'
import { HealthConnectRunner } from '../../src/features/healthconnect/HealthConnectRunner'
import { RecurringRunner } from '../../src/features/finance/RecurringRunner'
import { QuickActionsProvider } from '../../src/features/quick/QuickActions'
import { AppUpdateProvider } from '../../src/features/appUpdate/AppUpdateProvider'
import { SmartToastHost } from '../../src/features/smart/SmartToast'
import { SmartUiHost } from '../../src/features/smart/SmartUiHost'
import { SavedCopyNotice } from '../../src/ui/SavedCopyNotice'
import { Accent, moduleForSegment } from '../../src/ui/accent'

// A deep link straight to a module still has the tabs underneath it, so Back always has somewhere to go.
export const unstable_settings = { initialRouteName: '(tabs)' }

export default function AppLayout() {
  const { colors } = useTheme()
  // Each screen wears its module's colour, the same as on the web.
  const segments = useSegments() as string[]
  const leaf = segments.at(-1)
  return (
    <Accent module={moduleForSegment(!leaf || leaf === '(tabs)' ? 'index' : leaf)}>
    <AppUpdateProvider>
    <QuickActionsProvider>
      <RealtimeSync />
      <FreshOnly.Provider value={false}><ThemeSync /></FreshOnly.Provider>{/* only looks: the right colours from the start */}
      {/* These act by themselves, so they wait for the server's rows and never run on the copy saved on this phone. */}
      <FreshOnly.Provider value>
        <NotificationsBootstrap />
        <QuickLogSync />
        <RecurringRunner />
        <HealthConnectRunner />
        <SmartUiHost />
      </FreshOnly.Provider>
      <View style={{ flex: 1 }}>
        {/* Android draws edge to edge, so the system no longer makes room for the keyboard: without this it covers the field being typed in. */}
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'android'}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
            <Stack.Screen name="(tabs)" />
            {/* module/* and sync-check are plain stack screens: native push animation, iOS swipe-back, Android hardware back. */}
          </Stack>
        </KeyboardAvoidingView>
        {/* After the screens, so that it is drawn over them. */}
        <SmartToastHost />
      </View>
      <SavedCopyNotice />
    </QuickActionsProvider>
    </AppUpdateProvider>
    </Accent>
  )
}
