// A deploy replaces the page files, so a tab that was open before it asks for files that no longer exist ("Failed to fetch dynamically imported
// module"). The fix is to load the new version, once. The saved time stops a page that is genuinely broken from reloading in a loop.

const KEY = 'lifetrack:chunk-reload'
const WINDOW_MS = 30_000
const PATTERN =
  /dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css/i

/** Is this the "the files I want are gone" error, rather than a bug in a page? */
export const isChunkError = (error) => PATTERN.test(String(error?.message ?? error ?? ''))

/** True when a reload is allowed now (none in the last 30 s), and records it. Without storage it allows one per page load. */
export function claimReload(now = Date.now(), storage = typeof sessionStorage === 'undefined' ? null : sessionStorage) {
  try {
    const last = Number(storage?.getItem(KEY))
    if (last && now - last < WINDOW_MS) return false
    storage?.setItem(KEY, String(now))
  } catch {
    /* storage blocked: still allow this one reload */
  }
  return true
}

/** Forget the old service worker and its cached files, then load the page again from the network. */
export async function reloadFresh() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? []
    await Promise.all(regs.map((r) => r.unregister()))
    if (typeof caches !== 'undefined') await Promise.all((await caches.keys()).map((k) => caches.delete(k)))
  } catch {
    /* reload anyway */
  }
  window.location.reload()
}

/** Reloads for a new version if this error is one and no reload just happened. Returns whether it started one. */
export function reloadIfStale(error) {
  if (!isChunkError(error) || !claimReload()) return false
  reloadFresh()
  return true
}

let quiet = 0
/**
 * For a download nobody is waiting for (the background jobs, a form fetched before it is opened). If it fails, the page must not reload under the hands of
 * the person using it: `load` just rejects. Whoever needs the file later gets the error then, and with it the reload.
 */
export async function quietly(load) {
  quiet++
  try {
    return await load()
  } finally {
    quiet--
  }
}

/** Vite tells us when a lazy page's files fail to load. */
export function installChunkReload() {
  window.addEventListener('vite:preloadError', (e) => {
    if (!quiet && reloadIfStale(e.payload)) e.preventDefault()
  })
}
