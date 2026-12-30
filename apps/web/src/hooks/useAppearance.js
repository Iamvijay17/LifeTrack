import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { clockOf } from '@lifetrack/core/clock'
import { mergeJson } from '@lifetrack/core/offlineSync'
import { applyAppearance, normalizeAppearance, readStoredAppearance } from '@/lib/appearance'
import { getUserId } from '@/services/session'
import { useResolvedTheme } from './useTheme'
import { saveSettingsQuietly } from './settingsSave'
import { useSettings } from './useSettings'

// The preferences live in a tiny store of their own, because they must change the screen in the same frame (no waiting for a network round trip)
// and work before sign-in. The account copy is written a moment later; a failed write keeps the choice on this device and says so once.
let prefs = readStoredAppearance()
const subs = new Set()
const emit = () => subs.forEach((f) => f())
const subscribe = (f) => (subs.add(f), () => subs.delete(f))

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// A change is sent half a second after it was made. A page closed (or loaded again) before that has it on the device only, and the next visit would take the
// account's older copy for a newer one. So as long as a change is not known to have arrived there is a note about it: { user, prefs, account }, `account`
// being the copy it was made on. A note about other preferences than the ones kept here (another tab has written since) counts for nothing.
const UNSENT = 'lifetrack:appearance-unsent'
const keepNote = (note) => {
  try {
    if (note) localStorage.setItem(UNSENT, JSON.stringify(note))
    else localStorage.removeItem(UNSENT)
  } catch {
    /* no storage: a change counts once it has been sent */
  }
}
const readNote = () => {
  try {
    const note = JSON.parse(localStorage.getItem(UNSENT))
    return note && same(normalizeAppearance(note.prefs), prefs) ? { user: note.user, account: normalizeAppearance(note.account) } : null
  } catch {
    return null
  }
}
const left = readNote() // by the last visit

// The account copy `prefs` was last in step with (or that is being written now): what differs from it is this device's own unsent change.
let base = left?.account ?? prefs
let known = base // the same, but only what the account is known to hold
let lastRemote = null // JSON of the account copy we last read, so the same copy is looked at once
let timer = null
let warned = false

const dark = () => document.documentElement.classList.contains('dark')

async function pushToAccount() {
  const body = prefs
  const was = base
  base = body
  try {
    await saveSettingsQuietly({ appearance_prefs: body }, { appearance_prefs: was })
  } catch {
    if (base === body) base = was // still unsent: goes along with the next change
    // Most often the account has not had the appearance migration yet: the choice still holds here.
    if (!warned) {
      warned = true
      toast.message('Saved on this device only', {
        description: "Your account couldn't store this yet, so other devices keep their own look.",
      })
    }
  }
}

function sendSoon(ms) {
  clearTimeout(timer)
  timer = setTimeout(pushToAccount, ms)
}

/** Change one or more preferences: the screen updates now, the account a moment later. */
export function setAppearance(change) {
  const next = normalizeAppearance({ ...prefs, ...change, sidebar: { ...prefs.sidebar, ...(change.sidebar ?? {}) } })
  if (same(next, prefs)) return
  prefs = next
  applyAppearance(prefs, dark())
  emit()
  keepNote({ user: getUserId(), prefs, account: known })
  sendSoon(500)
}

export const resetAppearance = () => setAppearance({ ...normalizeAppearance({}), sidebar: { ...normalizeAppearance({}).sidebar } })

export const useAppearance = () => useSyncExternalStore(subscribe, () => prefs)

/** Mount once in the signed-in shell: applies the preferences, follows the theme, and adopts the account's copy (including changes from another device). */
export function useAppearanceSync() {
  const { row, settings } = useSettings()
  const current = useAppearance()
  const theme = useResolvedTheme()
  const remote = settings.appearance_prefs
  // The calendar used to have a clock of its own. A 24-hour one chosen there is the whole app's until one is chosen in Appearance.
  const clock = clockOf(settings)

  useEffect(() => {
    applyAppearance(current, theme === 'dark')
  }, [current, theme])

  useEffect(() => {
    if (!row) return
    const json = JSON.stringify([remote ?? {}, clock])
    if (json === lastRemote) return
    if (lastRemote === null && left && left.user !== getUserId()) base = prefs // what was left unsent is somebody else's
    lastRemote = json
    // A first sign-in on this account: a look chosen on this device before now is kept and sent up.
    const first = !remote || Object.keys(remote).length === 0
    if (first) base = normalizeAppearance({})
    // A change made here that the account does not have yet stays; everything else follows the account.
    const account = normalizeAppearance(clock === '24h' ? { ...remote, time_format: clock } : remote)
    const next = normalizeAppearance(mergeJson(base, prefs, account).value)
    base = account
    known = account
    if (!same(next, prefs)) {
      prefs = next
      applyAppearance(prefs, dark()) // before the pages are drawn again: the date and time format is read while they are
      emit()
    }
    if (same(next, account)) keepNote(null)
    else sendSoon(first ? 0 : 500)
  }, [row, remote, clock])
}
