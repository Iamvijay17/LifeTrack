import { page } from './pageReload'

// The service worker downloads a new version in the background and puts it in place at once. A tab that is open still runs the old one and has to load again.
// Left to itself the PWA plugin does that the moment the new version is there: some seconds after opening the app, after every release, and whatever was
// being typed was gone. Here the tab waits until nobody is using it and nothing would be lost.

const IDLE_MS = 60_000
const CHECK_MS = 5_000

const typedIn = new Set()
if (typeof window !== 'undefined')
  window.addEventListener(
    'input',
    (e) => {
      typedIn.forEach((field) => field.isConnected || typedIn.delete(field))
      if (e.target instanceof Element && e.target.matches('textarea, input:not([type=checkbox], [type=radio])')) typedIn.add(e.target)
    },
    true,
  )

/** Would loading the page again throw something away? What was typed counts until its field is gone, saved or not: waiting costs nothing. */
export function holdsWork() {
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return true
  if ([...typedIn].some((field) => field.isConnected && field.value)) return true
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
