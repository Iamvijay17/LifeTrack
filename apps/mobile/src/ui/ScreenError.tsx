import { Component, useEffect, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useRouter, useSegments, type ErrorBoundaryProps } from 'expo-router'
import { scrub } from '@lifetrack/data/errorReport'
import { errorLog } from '../lib/errors'
import { useTheme } from '../providers/ThemeProvider'
import { Button, Txt } from './index'

/**
 * What is shown instead of a page that could not be drawn. Without it React Native ends the app, each time the page is opened. The words are the website's
 * (components/shared/ErrorBoundary.jsx); the last line is for whoever has to find the fault.
 */
export function ScreenError({ error, retry }: ErrorBoundaryProps) {
  const { colors, radius, spacing } = useTheme()
  const router = useRouter()
  const route = useSegments().join('/')
  useEffect(() => { errorLog.report(error, route) }, [error, route])
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing.lg }}>
        <View accessibilityLiveRegion="assertive" style={{ gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.card }}>
          <Txt variant="heading">Something went wrong</Txt>
          <Txt muted>This page hit an unexpected error. Everything you saved is safe.</Txt>
          <Button title="Try again" onPress={() => { void retry() }} />
          {router.canGoBack() ? <Button title="Go back" variant="ghost" onPress={() => router.back()} /> : null}
          <Txt variant="small" muted>{scrub(error.message).slice(0, 200)}</Txt>
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

/** Around what runs beside the pages, such as the planning of reminders: when it breaks, the pages go on without it. */
export class Beside extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  componentDidCatch(error: unknown) { errorLog.report(error) }
  render() { return this.state.broken ? null : this.props.children }
}
