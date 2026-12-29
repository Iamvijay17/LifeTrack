import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The day shown by a screen whose form belongs to one day (journal, health log): the chosen one, else today. While the form has unsaved input the day stays
 * the one it was entered for, also past midnight; once it is saved or cleared the screen follows today again. The same as the web's useFormDay.
 */
export function useFormDay(today: string) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [kept, setKept] = useState<string | null>(null)
  const day = chosen ?? kept ?? today
  const shown = useRef(day)
  shown.current = day
  const keepDay = useCallback((unsaved: boolean) => {
    const now = shown.current
    setKept((k) => (unsaved ? (k ?? now) : null))
  }, [])
  return [day, setChosen, keepDay] as const
}

/** In the form: tells the screen whether there is unsaved input. A form that goes away has none. */
export function useKeepDay(keepDay: ((unsaved: boolean) => void) | undefined, unsaved: boolean) {
  useEffect(() => {
    if (!unsaved || !keepDay) return
    keepDay(true)
    return () => keepDay(false)
  }, [keepDay, unsaved])
}
