// Network and storage for the update check, with fetch and the key-value store passed in so tests need neither.
import { DEFAULT_PREFS, UpdateError, decideUpdate, parsePrefs, parseRelease, type CheckOutcome, type ReleaseInfo, type UpdatePrefs } from './core'

export const DEFAULT_REPO = 'Iamvijay17/LifeTrack'
export const CHECK_TIMEOUT_MS = 12_000

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

/** Asks GitHub for the newest published release of the repository. Every failure is an UpdateError with a kind the screen can word. */
export async function fetchLatestRelease(repo: string, doFetch: FetchLike, timeoutMs = CHECK_TIMEOUT_MS): Promise<ReleaseInfo> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Awaited<ReturnType<FetchLike>>
  try {
    res = await doFetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: controller.signal })
  } catch {
    // fetch rejects when there is no connection, the host is unreachable, or we aborted it ourselves.
    throw new UpdateError(controller.signal.aborted ? 'timeout' : 'offline')
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 404) throw new UpdateError('no_release')
  if (res.status === 403 || res.status === 429) throw new UpdateError('rate_limited')
  if (res.status >= 500) throw new UpdateError('server')
  if (!res.ok) throw new UpdateError('bad_response')
  let body: unknown
  try { body = await res.json() } catch { throw new UpdateError('bad_response') }
  return parseRelease(body, repo)
}

export async function checkForUpdate(installed: string, repo: string, doFetch: FetchLike, timeoutMs?: number): Promise<CheckOutcome> {
  return decideUpdate(installed, await fetchLatestRelease(repo, doFetch, timeoutMs))
}

// ---- saved settings ----

export const PREFS_KEY = 'lifetrack.appUpdate.v1'
export interface KeyValueStore { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }

export async function loadPrefs(store: KeyValueStore): Promise<UpdatePrefs> {
  try { return parsePrefs(await store.getItem(PREFS_KEY)) } catch { return DEFAULT_PREFS }
}

/** Storage that fails must never break the check: the switch still works for this session. */
export async function savePrefs(store: KeyValueStore, prefs: UpdatePrefs): Promise<void> {
  try { await store.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* kept in memory for this session */ }
}
