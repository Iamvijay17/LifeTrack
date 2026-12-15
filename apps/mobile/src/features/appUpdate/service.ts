// The update check against the private bucket, with the network passed in (an UpdateBackend) so tests need none. The real backend is in backend.ts.
import { DEFAULT_PREFS, MANIFEST_NAME, UpdateError, decideUpdate, parseManifest, parsePrefs, type CheckOutcome, type ReleaseInfo, type UpdatePrefs } from './core'

export const CHECK_TIMEOUT_MS = 12_000
/** A signed URL only has to live long enough to start the request; the download then runs on that open connection. */
export const MANIFEST_URL_SECONDS = 120
export const APK_URL_SECONDS = 15 * 60

/** What the check needs from the outside. Every method throws an UpdateError (with a kind the screen can word) on failure. */
export interface UpdateBackend {
  /** The signed-in person's id, or null when nobody is signed in. */
  session(): Promise<string | null>
  /** Whether this account is a platform administrator (the only account allowed to read the bucket). */
  isAdmin(): Promise<boolean>
  /** A short-lived URL for one object in the private bucket. */
  signedUrl(objectName: string, expiresInSeconds: number): Promise<string>
  /** GET a signed URL and parse the JSON. */
  getJson(url: string): Promise<unknown>
}

/**
 * Not signed in, not an administrator, offline, nothing published, an unreadable latest.json: each is its own UpdateError.
 * The administrator check comes first on purpose: Storage answers "not found" both for a missing file and for a file this account may not see.
 */
export async function checkForUpdate(installed: string, backend: UpdateBackend): Promise<CheckOutcome> {
  if (!(await backend.session())) throw new UpdateError('not_signed_in')
  if (!(await backend.isAdmin())) throw new UpdateError('not_admin')
  const url = await backend.signedUrl(MANIFEST_NAME, MANIFEST_URL_SECONDS)
  return decideUpdate(installed, parseManifest(await backend.getJson(url)))
}

/** A fresh signed address for the APK of this release. */
export const apkUrl = (release: ReleaseInfo, backend: UpdateBackend) => backend.signedUrl(release.apkName, APK_URL_SECONDS)

// ---- turning transport failures into the right UpdateError ----

interface ErrorLike { message?: unknown; status?: unknown; statusCode?: unknown; code?: unknown }

/**
 * `status` is the HTTP status when there was a response; no status at all means the request never got an answer (offline, DNS, reset).
 * Storage reports a missing or hidden object as 400 or 404 "Object not found".
 */
export function classifyFailure(error: unknown, status?: number | null): UpdateError {
  if (error instanceof UpdateError) return error
  const e = (typeof error === 'object' && error ? error : {}) as ErrorLike
  const codes = [status, e.status, e.statusCode].map(Number).filter((n) => Number.isFinite(n) && n > 0)
  const message = typeof e.message === 'string' ? e.message : ''
  const code = codes[0]
  if (!code) return new UpdateError('offline')
  if (codes.includes(401) || (/jwt|not authenticated/i.test(message) && code < 500)) return new UpdateError('not_signed_in')
  if (codes.includes(403)) return new UpdateError('not_admin')
  if (codes.includes(404) || (code === 400 && /not.?found/i.test(message))) return new UpdateError('no_release')
  if (codes.includes(429)) return new UpdateError('rate_limited')
  if (code >= 500) return new UpdateError('server')
  return new UpdateError('bad_response')
}

/** GET a URL and read JSON, giving up after `timeoutMs`. */
export async function fetchJson(url: string, doFetch: (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>, timeoutMs = CHECK_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let res: Awaited<ReturnType<typeof doFetch>>
    try {
      res = await doFetch(url, { signal: controller.signal })
    } catch {
      throw new UpdateError(controller.signal.aborted ? 'timeout' : 'offline')
    }
    if (!res.ok) throw classifyFailure({}, res.status)
    try { return await res.json() } catch { throw new UpdateError('bad_response') }
  } finally {
    clearTimeout(timer)
  }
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
