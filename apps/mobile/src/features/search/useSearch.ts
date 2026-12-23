import { useCallback, useEffect, useMemo, useState } from 'react'
import { hasCriteria } from '@lifetrack/core/globalSearch'
import { store } from '../../data/client'
import { runSearch, withoutLocked, type SearchPage } from './search'

export const DEBOUNCE_MS = 250
interface Answer { key: string; page: SearchPage | null; error: (Error & { isNetwork?: boolean }) | null }
const NONE: Answer = { key: '', page: null, error: null }

/**
 * Searches for `text` a moment after typing stops. `busy` means a newer answer is on its way; `page` is then the previous one. The answer to an
 * older question is ignored, however late it arrives. `submit` searches at once (the keyboard's Search key, or a recent search).
 */
export function useSearch(text: string, closed: string[]) {
  const typed = text.trim()
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [answer, setAnswer] = useState<Answer>(NONE)
  useEffect(() => {
    if (!typed) { setQuery(''); return }
    const t = setTimeout(() => setQuery(typed), DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [typed])

  const closedKey = closed.join(',')
  const key = JSON.stringify([query, closedKey, attempt])
  useEffect(() => {
    if (!hasCriteria({ q: query })) { setAnswer(NONE); return }
    let live = true
    runSearch(store.rpc, query, closedKey ? closedKey.split(',') : []).then(
      (page) => { if (live) setAnswer({ key, page, error: null }) },
      (error) => { if (live) setAnswer({ key, page: null, error }) },
    )
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- `key` is made of everything the search depends on

  const page = useMemo(() => answer.page && withoutLocked(answer.page, closedKey ? closedKey.split(',') : []), [answer.page, closedKey])
  const idle = !hasCriteria({ q: typed })
  return {
    idle,
    busy: !idle && (typed !== query || answer.key !== key),
    page,
    error: answer.error,
    submit: useCallback((q: string) => setQuery(q.trim()), []),
    retry: useCallback(() => setAttempt((n) => n + 1), []),
  }
}
