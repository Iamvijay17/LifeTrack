import { useCallback, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { toAppError } from '@lifetrack/data'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The record a tap was made on: the first argument that is a row, or the id of one. */
const recordOf = (args: unknown[]) => {
  for (const a of args) {
    if (typeof a === 'string' && UUID.test(a)) return a
    if (a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string') return (a as { id: string }).id
  }
}

/**
 * Wraps a write: tracks pending state, ignores re-entry while pending, and reports failures to the user. Only a repeat on the same record is ignored: in a
 * list, the next row can be tapped while the one before is still being saved. `per(...args)`: what a repeat is, when that is not the record.
 * The third thing it gives back tells whether this record (or what `per` gives) is being saved right now.
 */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>, opts: { errorTitle?: string; per?: (...args: A) => unknown } = {}) {
  const [saving, setSaving] = useState<ReadonlySet<unknown>>(new Set())
  const running = useRef(new Set<unknown>())
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    const what = opts.per ? opts.per(...args) : recordOf(args)
    if (running.current.has(what)) return undefined
    running.current.add(what); setSaving(new Set(running.current))
    try { return await fn(...args) }
    catch (e) { Alert.alert(opts.errorTitle ?? 'Could not save', toAppError(e).message); return undefined }
    finally { running.current.delete(what); setSaving(new Set(running.current)) }
  }, [fn, opts.errorTitle]) // eslint-disable-line react-hooks/exhaustive-deps -- callers pass a fresh `fn` with a fresh `per`
  return [run, saving.size > 0, (what: unknown) => saving.has(what)] as const
}
