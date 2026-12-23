import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import * as SystemUI from 'expo-system-ui'
import { radius, spacing, theme, type ColorName } from '@lifetrack/design-tokens'
import { useDisplayVersion } from '../lib/displayPrefs'

export type ThemePreference = 'system' | 'dark' | 'light'
interface Theme { scheme: 'light' | 'dark'; colors: Record<ColorName, string>; radius: typeof radius; spacing: typeof spacing; preference: ThemePreference; setPreference: (p: ThemePreference) => void; /** Changes with the date and time format, so everything drawn with the theme is drawn again. */ dates: number }
const Ctx = createContext<Theme | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme()
  const [preference, setPreference] = useState<ThemePreference>('system')
  // 'system' follows the device (dark is the brand default when the device doesn't say); the saved account preference overrides it.
  const scheme: 'light' | 'dark' = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference
  // The native root view colour follows the theme: no white flash behind the keyboard, during transitions or under edge-to-edge bars.
  useEffect(() => { SystemUI.setBackgroundColorAsync(theme(scheme).background).catch(() => {}) }, [scheme])
  const dates = useDisplayVersion()
  const value = useMemo<Theme>(() => ({ scheme, colors: theme(scheme), radius, spacing, preference, setPreference, dates }), [scheme, preference, dates])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export const useTheme = () => {
  const t = useContext(Ctx)
  if (!t) throw new Error('useTheme must be used inside ThemeProvider')
  return t
}
