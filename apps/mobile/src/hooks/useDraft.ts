import { useEffect, useRef, useState } from 'react'
import { keepTouched } from '@lifetrack/core/healthWellness'

/**
 * What a form holds that stays on the screen and edits one stored record (a day's journal, a settings card). `version` changes when the stored record does,
 * also from another device: fields that were not touched take the new value, typed ones stay. Another `recordKey` (another day) replaces the whole form.
 */
export function useDraft<T extends object>(recordKey: string, version: string, stored: T) {
  const [draft, setDraft] = useState<T>(stored)
  const before = useRef(stored)
  const shown = useRef(recordKey)
  useEffect(() => {
    const was = before.current
    const switched = shown.current !== recordKey
    before.current = stored
    shown.current = recordKey
    setDraft((d) => (switched ? stored : (keepTouched(d, was, stored) as T)))
  }, [recordKey, version]) // eslint-disable-line react-hooks/exhaustive-deps -- `stored` is new on every render; the version says when it changed
  return [draft, setDraft] as const
}
