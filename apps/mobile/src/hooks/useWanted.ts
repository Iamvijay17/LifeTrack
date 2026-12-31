import { useEffect, useState } from 'react'

/** After its save has ended, a change reaches the screen a moment later. The old value must not show up again in between. */
const ARRIVES_WITHIN_MS = 200

/**
 * What a tick or a switch shows: what was just chosen, at once, and what is stored as soon as the save has ended. So it goes back when the save failed.
 * `want(value, save)`: `save` is what the action gave back; without a promise nothing is waited for. `saving`: until then a further tap would be ignored.
 */
export function useWanted<T>(stored: T) {
  const [wanted, setWanted] = useState<{ value: T; ended: boolean } | null>(null)
  useEffect(() => {
    if (!wanted?.ended) return
    const timer = setTimeout(() => setWanted(null), Object.is(stored, wanted.value) ? 0 : ARRIVES_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [stored, wanted])
  const want = (value: T, save: unknown) => {
    if (!(save instanceof Promise)) return
    const mine = { value, ended: false }
    setWanted(mine)
    const end = () => setWanted((now) => (now === mine ? { value, ended: true } : now))
    save.then(end, end)
  }
  return [wanted ? wanted.value : stored, want, wanted !== null] as const
}
