// The error log on this phone, and what the app does about an error that nothing caught (the rules: ./errorLog.ts). index.ts installs it before the first page is loaded.
import { Alert } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { createErrorHandler, createErrorLog, isLostConnection } from './errorLog'

export const errorLog = createErrorLog(AsyncStorage)

let shown = false
/** The first page is on the screen. */
export const appIsShown = () => { shown = true }

interface PromiseTracker { enablePromiseRejectionTracker?: (options: { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void }) => void }

export function installErrorHandling() {
  if (__DEV__) return // React Native's red page says more
  ErrorUtils.setGlobalHandler(createErrorHandler({
    log: errorLog,
    isShown: () => shown,
    tell: () => Alert.alert('Something went wrong', 'LifeTrack hit an unexpected error. Everything you saved is safe.'),
    end: ErrorUtils.getGlobalHandler(),
  }))
  const { HermesInternal } = globalThis as { HermesInternal?: PromiseTracker }
  HermesInternal?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (_id, error) => { if (!isLostConnection(error)) errorLog.report(error) } })
}
