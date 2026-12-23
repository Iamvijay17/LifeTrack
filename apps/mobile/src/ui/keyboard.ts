import { useEffect, useState } from 'react'
import { Keyboard } from 'react-native'

/** True while the on-screen keyboard is up. It covers the system navigation bar, so nothing has to keep clear of that bar meanwhile. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    const subs = [Keyboard.addListener('keyboardDidShow', () => setOpen(true)), Keyboard.addListener('keyboardDidHide', () => setOpen(false))]
    return () => subs.forEach((s) => s.remove())
  }, [])
  return open
}
