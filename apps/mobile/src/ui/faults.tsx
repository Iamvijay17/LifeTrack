import { createContext, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { Text, View } from 'react-native'
import type { Box, ScrollPage } from '../lib/toTop'
import { useTheme } from '../providers/ThemeProvider'
import { FadeIn } from './motion'

const Faults = createContext<Set<Box> | null>(null)
/** The field that says what is wrong is above its message: its label, itself, and some room. */
const ABOVE = 110

/** What is wrong with a field, under it. */
export function FieldError({ children }: { children?: string | null }) {
  const { colors } = useTheme()
  const faults = useContext(Faults)
  const ref = useRef<Box>(null)
  useEffect(() => {
    const at = ref.current
    if (!children || !at || !faults) return
    faults.add(at)
    return () => { faults.delete(at) }
  }, [children, faults])
  if (!children) return null
  return <View ref={ref} collapsable={false}><FadeIn y={-4}><Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{children}</Text></FadeIn></View>
}

/**
 * Around the fields of a form, inside the scroll view `list`. `refused` counts the saves that were refused because of a field (useZodForm): each time it
 * goes up, the first field that says what is wrong is scrolled into view. The button that saves is at the end of a form, so it is often out of sight.
 */
export function ShowsFaults({ refused = 0, list, children }: { refused?: number; list: RefObject<ScrollPage | null>; children: ReactNode }) {
  const faults = useRef(new Set<Box>()).current
  useEffect(() => {
    const page = list.current?.getInnerViewRef()
    if (!refused || !page) return
    let first = Infinity
    for (const at of faults) at.measureLayout(page, (_x, y) => { if (y < first) { first = y; list.current?.scrollTo({ y: Math.max(0, y - ABOVE), animated: true }) } })
  }, [refused]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each refused save, not as errors come and go while typing
  return <Faults.Provider value={faults}>{children}</Faults.Provider>
}
