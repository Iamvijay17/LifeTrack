import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'

/** How high the on-screen keyboard is; 0 while there is none. */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(() => (Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 1) : 0))
  useEffect(() => {
    const subs = [Keyboard.addListener('keyboardDidShow', (e) => setHeight(e?.endCoordinates?.height || 1)), Keyboard.addListener('keyboardDidHide', () => setHeight(0))]
    return () => subs.forEach((s) => s.remove())
  }, [])
  return height
}
/** True while the on-screen keyboard is up. It covers the system navigation bar, so nothing has to keep clear of that bar meanwhile. */
export const useKeyboardOpen = () => useKeyboardHeight() > 0
