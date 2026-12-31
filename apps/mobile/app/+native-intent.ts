import { Linking, Platform } from 'react-native'
import { pathFromUrl } from '../src/lib/deepLinks'

/** Longer than any phone needs to show the app; then it opens on the Dashboard. */
export const PATIENCE_MS = 3000

/**
 * Expo Router waits 150 ms for the link that opened the app, then opens the Dashboard. That is too short when a part of the app already runs (after a tap on the
 * home screen widget or on a reminder's button): React Native only knows the link once Android shows the app. So ask again, and wait for it.
 */
export async function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): Promise<string> {
  if (!initial || Platform.OS !== 'android' || pathFromUrl(path) !== '/') return path
  let timer: ReturnType<typeof setTimeout> | undefined
  const link = await Promise.race([
    Linking.getInitialURL().catch(() => null),
    new Promise<null>((done) => { timer = setTimeout(() => done(null), PATIENCE_MS) }),
  ])
  clearTimeout(timer)
  return link ?? path
}
