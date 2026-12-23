import { useEffect, useRef } from 'react'
import { useCopyOnScreen } from '@/hooks/store'
import { celebrate } from '@/lib/celebrate'

/**
 * Clearing the whole day is worth a moment of confetti, but only when it just happened, not on every visit to a finished day: not either when the
 * device's copy still had something open and the server says it was finished elsewhere. On its own so that the server's answer re-renders only this.
 */
export function DayCleared({ remaining, total }) {
  const copy = useCopyOnScreen()
  const last = useRef(null)
  useEffect(() => {
    if (copy) return
    if (last.current > 0 && remaining === 0 && total > 0) celebrate()
    last.current = remaining
  }, [remaining, total, copy])
  return null
}
