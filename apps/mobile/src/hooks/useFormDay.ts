import { useCallback, useEffect, useRef, useState } from 'react'
import { confirmDiscard } from '../ui/confirm'
import { useUnsaved } from '../ui/LeaveGuard'

/**
 * The day shown by a screen whose form belongs to one day (journal, health log): the chosen one, else today. While the form has unsaved input the day stays
 * the one it was entered for, also past midnight; once it is saved or cleared the screen follows today again. The same as the web's useFormDay.
 * Another day replaces the form, so choosing one while there is unsaved input asks first, and so does leaving the page. Gives back whether the day was chosen.
 */
export function useFormDay(today: string) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [kept, setKept] = useState<string | null>(null)
  const day = chosen ?? kept ?? today
  const shown = useRef({ day, unsaved: false })
  shown.current.day = day
  const keepDay = useCallback((unsaved: boolean) => {
    const now = shown.current
    now.unsaved = unsaved
    setKept((k) => (unsaved ? (k ?? now.day) : null))
  }, [])
  const setDay = useCallback(async (next: string | null) => {
    const now = shown.current
    if (now.unsaved && (next ?? today) !== now.day && !(await confirmDiscard())) return false
    setChosen(next)
    return true
  }, [today])
  useUnsaved(kept !== null)
  return [day, setDay, keepDay] as const
}

/** In the form: tells the screen whether there is unsaved input. A form that goes away has none. */
export function useKeepDay(keepDay: ((unsaved: boolean) => void) | undefined, unsaved: boolean) {
  useEffect(() => {
    if (!unsaved || !keepDay) return
    keepDay(true)
    return () => keepDay(false)
  }, [keepDay, unsaved])
}
