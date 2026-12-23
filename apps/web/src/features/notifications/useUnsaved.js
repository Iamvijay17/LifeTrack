import { useRef, useState } from 'react'

/**
 * Edits that are on screen but not yet in the account: `{ field: { value } }`. The form shows them over the saved settings, so what another device
 * saves still appears, and only what was changed here is sent.
 */
export function useUnsaved() {
  const [edits, setEdits] = useState({})
  const latest = useRef(edits)
  const put = (next) => {
    latest.current = next
    setEdits(next)
  }
  return {
    edits,
    /** Adds changes and returns every edit that is waiting. */
    add(changes) {
      put({ ...latest.current, ...Object.fromEntries(Object.entries(changes).map(([k, value]) => [k, { value }])) })
      return latest.current
    },
    /** These were saved, or refused: show what the account has, except where the person has made a newer edit since. */
    settle(sent) {
      put(Object.fromEntries(Object.entries(latest.current).filter(([k, edit]) => sent[k] !== edit)))
    },
  }
}
