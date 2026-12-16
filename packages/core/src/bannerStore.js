// The small store behind banners: holds the saved banner state, writes it to this device at once and to the account a moment later, and folds in
// what other devices wrote. The web app and the phone both use this file; they only supply the storage (localStorage / AsyncStorage) and the
// account write. Without a network, or before the account has the `banner_state` column, everything keeps working from this device's copy.
import { EMPTY_STATE, mergeBannerState, normalizeBannerState } from './banners'

/** JSON with sorted keys, so two states that mean the same thing compare equal whatever order their keys were built in. */
export function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'null'
}
export const sameState = (a, b) => stableJson(a) === stableJson(b)

/**
 * @param {object} io
 * @param {(state: object) => void} [io.saveLocal]            write this device's copy (sync or async; errors are ignored)
 * @param {(state: object) => Promise<void>} [io.saveRemote]  write the account's copy; a rejection leaves the change to be retried on the next change
 * @param {() => number} [io.now]
 * @param {number} [io.debounceMs]
 */
export function createBannerStore({ saveLocal, saveRemote, now = Date.now, debounceMs = 600 } = {}) {
  let state = EMPTY_STATE
  let remote = null // what we last saw in (or wrote to) the account, normalized
  let timer = null
  let ready = false
  let session = { shown: new Set() }
  const subs = new Set()
  const emit = () => subs.forEach((f) => f())

  const writeLocal = () => {
    try {
      const r = saveLocal?.(state)
      if (r && typeof r.catch === 'function') r.catch(() => {})
    } catch {
      /* private mode, full storage: the account copy still holds it */
    }
  }
  const push = async () => {
    timer = null
    if (!saveRemote || (remote && sameState(remote, state))) return
    const body = state
    try {
      await saveRemote(body)
      remote = body
    } catch {
      /* the account may not have the column yet, or we are offline: this device keeps working and the next change tries again */
    }
  }
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(push, debounceMs)
  }
  const set = (next) => {
    if (sameState(next, state)) return false
    state = next
    writeLocal()
    emit()
    if (ready) schedule()
    return true
  }

  return {
    get: () => state,
    subscribe: (fn) => (subs.add(fn), () => subs.delete(fn)),
    /** What this app session has already started showing. It is forgotten when the app restarts, which is what makes a "cooldown" mean "next visit". */
    session: () => session,
    markShown(keys) {
      keys.forEach((k) => session.shown.add(k))
    },
    /** Start for a signed-in person with this device's saved copy (any shape). Sync with the account once it is known (`receiveRemote`). */
    start(local) {
      clearTimeout(timer)
      session = { shown: new Set() }
      remote = null
      ready = true
      state = normalizeBannerState(local)
      emit()
    },
    /** Stop (signed out): forget everything held for the person. Nothing is written. */
    stop() {
      clearTimeout(timer)
      ready = false
      remote = null
      state = EMPTY_STATE
      session = { shown: new Set() }
      emit()
    },
    /** The account's copy arrived (first load, or a change made on another device). Merged in; if this device knows more, it is sent back. */
    receiveRemote(raw) {
      if (!ready) return
      const theirs = normalizeBannerState(raw)
      remote = theirs
      const merged = mergeBannerState(state, theirs)
      const changed = set(merged)
      if (!changed && !sameState(theirs, state)) schedule()
    },
    /** Change the state: `fn(state, nowMs)` returns the next one. */
    update(fn) {
      if (!ready) return
      set(normalizeBannerState(fn(state, now())))
    },
    /** Write the account copy now (e.g. when the tab is closing). */
    flush: () => (timer ? (clearTimeout(timer), push()) : Promise.resolve()),
  }
}
