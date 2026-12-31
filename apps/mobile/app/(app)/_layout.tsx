import { KeyboardAvoidingView, Platform, View } from 'react-native'
import { Stack, useSegments } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FreshOnly } from '../../src/data/freshOnly'
import { useTheme } from '../../src/providers/ThemeProvider'
import { ErrorReports } from '../../src/providers/ErrorReports'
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
import { SavedCopyNotice, useNotice } from '../../src/ui/SavedCopyNotice'
import { Beside, ScreenError } from '../../src/ui/ScreenError'
import { useKeyboardOpen } from '../../src/ui/keyboard'
import { Accent, moduleForSegment } from '../../src/ui/accent'

export const unstable_settings = {
  // A deep link straight to a module still has the tabs underneath it, so Back always has somewhere to go.
  anchor: '(tabs)',
  // In place of a page that cannot be drawn, also one of the tabs; the others go on.
  screenErrorBoundary: ScreenError,
}

/** The pages. All but the tabs, whose bar does it, keep clear of the system navigation bar here: Android draws the app behind it, and it covered the last row. */
function Screens() {
  const { colors } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const covered = useKeyboardOpen() // the keyboard lies over that bar
  const notice = useNotice() // it sits under the pages and keeps clear of the bar itself
  const contentStyle = { backgroundColor: colors.background }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { ...contentStyle, paddingBottom: covered || notice ? 0 : bottom } }}>
      <Stack.Screen name="(tabs)" options={{ contentStyle }} />
      {/* module/* and sync-check are plain stack screens: native push animation, iOS swipe-back, Android hardware back. */}
    </Stack>
  )
}

export default function AppLayout() {
  // Each screen wears its module's colour, the same as on the web.
  const segments = useSegments() as string[]
  const leaf = segments.at(-1)
  const route = segments.join('/')
  return (
    <Accent module={moduleForSegment(!leaf || leaf === '(tabs)' ? 'index' : leaf)}>
    <AppUpdateProvider>
    <QuickActionsProvider>
      <ErrorReports route={route} />
      <Beside><RealtimeSync /></Beside>
      <Beside><FreshOnly.Provider value={false}><ThemeSync /></FreshOnly.Provider></Beside>{/* only looks: the right colours from the start */}
      {/* These act by themselves, so they wait for the server's rows and never run on the copy saved on this phone. */}
      <FreshOnly.Provider value>
        <Beside><NotificationsBootstrap /></Beside>
        <Beside><QuickLogSync /></Beside>
        <Beside><RecurringRunner /></Beside>
        <Beside><HealthConnectRunner /></Beside>
        <Beside><SmartUiHost /></Beside>
      </FreshOnly.Provider>
      <View style={{ flex: 1 }}>
        {/* Android draws edge to edge, so the system no longer makes room for the keyboard: without this it covers the field being typed in. */}
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'android'}>
          <Screens />
        </KeyboardAvoidingView>
        {/* After the screens, so that it is drawn over them. */}
        <Beside><SmartToastHost /></Beside>
      </View>
      <Beside><SavedCopyNotice /></Beside>
    </QuickActionsProvider>
    </AppUpdateProvider>
    </Accent>
  )
}
