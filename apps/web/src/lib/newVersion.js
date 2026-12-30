import { page } from './pageReload'

// The service worker downloads a new version in the background and puts it in place at once. A tab that is open still runs the old one and has to load again.
// Left to itself the PWA plugin does that the moment the new version is there: some seconds after opening the app, after every release, and whatever was
// being typed was gone. Here the tab waits until nobody is using it and nothing would be lost.

const IDLE_MS = 60_000
const CHECK_MS = 5_000

// Fields that were typed in, and forms in which something was pressed (a mood, a day, a switch).
const inUse = new Set()
const FIELD = 'textarea, input:not([type=checkbox], [type=radio])'
if (typeof window !== 'undefined')
  for (const [event, find] of [
    ['input', (el) => el.closest(FIELD)],
    ['click', (el) => el.closest('form')],
  ])
    window.addEventListener(
      event,
      (e) => {
        inUse.forEach((el) => el.isConnected || inUse.delete(el))
        const el = e.target instanceof Element && find(e.target)
        if (el) inUse.add(el)
      },
      true,
    )

/** Would loading the page again throw something away? What was entered counts until its form is gone, saved or not: waiting costs nothing. */
export function holdsWork() {
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return true
  if (window.documentPictureInPicture?.window) return true // the companion floats above other windows: it would close with the page it belongs to
  if ([...inUse].some((el) => el.isConnected && (el.value || el.matches('form')))) return true
  // Whoever would ask "leave this page?" has something unsaved: a save on its way, a layout or a workflow being edited.
  return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}

let ready = false
/** Is a newer version in place, so that loading the page again is all it takes to get it? */
export const newVersionReady = () => ready

/** The new version is in place: load it when the tab is out of sight, or when nobody has touched it for a minute. */
export function loadNewVersion() {
  if (ready) return
  ready = true
  let touched = Date.now()
  const check = () => {
    if ((document.hidden || Date.now() - touched >= IDLE_MS) && !holdsWork()) page.reload()
  }
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
    window.addEventListener(type, () => (touched = Date.now()), { capture: true, passive: true })
  document.addEventListener('visibilitychange', check)
  setInterval(check, CHECK_MS)
  check()
}
