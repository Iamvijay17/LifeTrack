import { useEffect, useState } from 'react'
import { isChunkError, quietly } from '@/lib/chunkReload'
import { reportError } from '@/lib/errorReporting'

const RETRY_MS = 30_000
/** Runs `fn` once the browser has nothing more urgent to do, at the latest after two seconds. Safari has no requestIdleCallback. */
const whenIdle = (fn) => {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: 2000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(fn, 300)
  return () => clearTimeout(id)
}

/**
 * A component that is downloaded after the page is on screen; null until it is here. A failed download must not take the app down (as a lazy component's
 * would), and must not be the end of it either, because reminders depend on it: it is tried again every half minute and when the connection is back.
 * `load` has to wait for `arrived(...)` before its import(): on its own, a failed import() cannot be repeated in Chrome.
 */
export function useAfterFirstPaint(load) {
  const [Component, setComponent] = useState(null)
  useEffect(() => {
    let alive = true
    let timer = 0
    const run = () => {
      clearTimeout(timer)
      quietly(load).then(
        (C) => {
          window.removeEventListener('online', run)
          if (alive) setComponent(() => C)
        },
        (error) => {
          if (!alive) return
          if (!isChunkError(error)) reportError('frontend', error)
          timer = setTimeout(run, RETRY_MS)
        },
      )
    }
    const cancel = whenIdle(run)
    window.addEventListener('online', run)
    return () => {
      alive = false
      cancel()
      clearTimeout(timer)
      window.removeEventListener('online', run)
    }
  }, [load])
  return Component
}
