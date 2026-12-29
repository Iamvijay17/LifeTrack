import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The day shown by a page whose form belongs to one day (journal, health log): the chosen one, else today. While the form has unsaved input the day stays
 * the one it was entered for, also past midnight; once it is saved or cleared the page follows today again.
 *   const [day, setDay, keepDay] = useFormDay(today)   // keepDay goes to the form, see useKeepDay
 */
export function useFormDay(today) {
  const [chosen, setChosen] = useState(null)
  const [kept, setKept] = useState(null)
  const day = chosen ?? kept ?? today
  const shown = useRef(day)
  shown.current = day
  const keepDay = useCallback((unsaved) => {
    const now = shown.current
    setKept((k) => (unsaved ? (k ?? now) : null))
  }, [])
  return [day, setChosen, keepDay]
}

/** In the form: tells the page whether there is unsaved input. A form that goes away has none. */
export function useKeepDay(keepDay, unsaved) {
  useEffect(() => {
    if (!unsaved || !keepDay) return
    keepDay(true)
    return () => keepDay(false)
  }, [keepDay, unsaved])
}
