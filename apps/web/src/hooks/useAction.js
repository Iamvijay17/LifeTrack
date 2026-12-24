import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { actionSucceeded } from '@/lib/interaction/feedback'
import { toAppError } from '@/services/errors'

/**
 * Wraps an async handler: blocks duplicate submissions (ref lock, so double-clicks within one
 * render can't slip through), exposes `pending`, and surfaces failures as toasts (never silent).
 * The promise resolves to the result, or `undefined` on failure so callers can keep the form open.
 * `per(...args)`: for a row of buttons that can be tapped one after another. Only a repeat of the same thing is blocked, not the next one.
 */
export function useAction(fn, { success, error: errMsg, per } = {}) {
  const running = useRef(new Set())
  const [pending, setPending] = useState(false)
  const run = useCallback(
    async (...args) => {
      const what = per?.(...args)
      if (running.current.has(what)) return undefined
      running.current.add(what)
      setPending(true)
      try {
        const out = await fn(...args)
        actionSucceeded()
        if (success) toast.success(typeof success === 'function' ? success(out) : success)
        return out === undefined ? true : out
      } catch (e) {
        const err = toAppError(e)
        toast.error(errMsg ? `${errMsg}: ${err.message}` : err.message)
        return undefined
      } finally {
        running.current.delete(what)
        setPending(running.current.size > 0)
      }
    },
    // Callers pass a fresh closure each render, so `fn` already changes whenever `success`/`errMsg`/`per` could.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fn],
  )
  return [run, pending]
}
