import { useCallback, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { toAppError } from '@lifetrack/data'

/**
 * Wraps a write: tracks pending state, ignores re-entry while pending, and reports failures to the user. `per(...args)`: for a row of buttons that can be
 * tapped one after another. Only a repeat of the same thing is ignored, not the next one.
 */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>, opts: { errorTitle?: string; per?: (...args: A) => unknown } = {}) {
  const [pending, setPending] = useState(false)
  const running = useRef(new Set<unknown>())
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    const what = opts.per?.(...args)
    if (running.current.has(what)) return undefined
    running.current.add(what); setPending(true)
    try { return await fn(...args) }
    catch (e) { Alert.alert(opts.errorTitle ?? 'Could not save', toAppError(e).message); return undefined }
    finally { running.current.delete(what); setPending(running.current.size > 0) }
  }, [fn, opts.errorTitle]) // eslint-disable-line react-hooks/exhaustive-deps -- callers pass a fresh `fn` with a fresh `per`
  return [run, pending] as const
}
