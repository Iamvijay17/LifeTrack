// "Check for update" for the sideloaded Android APK. Everything here is pure (no network, no storage, no React Native),
// so it is unit tested in tests/appUpdate.test.ts. The I/O lives in service.ts, native.ts and AppUpdateProvider.tsx.

export type UpdateErrorKind = 'offline' | 'timeout' | 'rate_limited' | 'server' | 'bad_response' | 'no_release' | 'bad_version' | 'download' | 'install'

export class UpdateError extends Error {
  constructor(readonly kind: UpdateErrorKind, detail?: string) {
    super(detail ?? messageFor(kind))
    this.name = 'UpdateError'
  }
}

/** Short, plain sentences shown to the person. */
export function messageFor(kind: UpdateErrorKind): string {
  switch (kind) {
    case 'offline': return 'No internet. Connect and try again.'
    case 'timeout': return 'The update server took too long. Try again.'
    case 'rate_limited': return 'Too many checks right now. Try again in a few minutes.'
    case 'server': return 'The update server has a problem. Try again later.'
    case 'bad_response': return 'The update information could not be read. Try again later.'
    case 'no_release': return 'No release has been published yet.'
    case 'bad_version': return 'This app has no readable version number.'
    case 'download': return 'The download did not finish. Try again.'
    case 'install': return 'The installer could not be opened. Try again.'
  }
}

export interface ReleaseInfo {
  version: string
  tag: string
  apkUrl: string
  apkName: string
  /** Bytes, from the release asset; used to detect a cut-off download. */
  apkSize: number | null
  notes: string
  publishedAt: string | null
  pageUrl: string
}

// ---- versions ----

/** "v2.9.7", "2.9" and "2.9.7-beta.1" all read; anything else is null. A pre-release suffix is ignored. */
export function parseVersion(text: unknown): [number, number, number] | null {
  if (typeof text !== 'string') return null
  const m = text.trim().match(/^v?(\d{1,9})(?:\.(\d{1,9}))?(?:\.(\d{1,9}))?(?:[-+][0-9A-Za-z.+-]*)?$/)
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null
}

/** -1 when a is older than b, 0 when equal, 1 when newer; null when either is unreadable. */
export function compareVersions(a: unknown, b: unknown): -1 | 0 | 1 | null {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return null
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

/** "2.9.7" in a fixed form, so "v2.9" and "2.9.0" show the same. */
export const normalizeVersion = (text: unknown): string | null => parseVersion(text)?.join('.') ?? null

// ---- the release feed (GitHub "latest release" JSON) ----

const asString = (v: unknown) => (typeof v === 'string' ? v : '')

/** The download must come from this repository's own releases, whatever the feed says. */
export const isTrustedApkUrl = (url: string, repo: string) => url.startsWith(`https://github.com/${repo}/releases/download/`)

/**
 * Reads GitHub's `releases/latest` answer. Throws UpdateError('no_release') when the release has no APK
 * and UpdateError('bad_response') when the answer is not a release at all.
 */
export function parseRelease(json: unknown, repo: string): ReleaseInfo {
  if (!json || typeof json !== 'object') throw new UpdateError('bad_response')
  const r = json as Record<string, unknown>
  if (r.draft === true || r.prerelease === true) throw new UpdateError('no_release')
  const tag = asString(r.tag_name)
  const version = normalizeVersion(tag)
  if (!version) throw new UpdateError('bad_response')
  const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []
  const apk = assets.find((a) => a && /\.apk$/i.test(asString(a.name)) && isTrustedApkUrl(asString(a.browser_download_url), repo))
  if (!apk) throw new UpdateError('no_release', 'This release has no APK to install.')
  const size = typeof apk.size === 'number' && Number.isFinite(apk.size) && apk.size > 0 ? apk.size : null
  return {
    version, tag,
    apkUrl: asString(apk.browser_download_url), apkName: asString(apk.name), apkSize: size,
    notes: asString(r.body).trim(), publishedAt: asString(r.published_at) || null,
    pageUrl: asString(r.html_url) || `https://github.com/${repo}/releases/tag/${tag}`,
  }
}

export type CheckOutcome = { kind: 'available'; release: ReleaseInfo } | { kind: 'upToDate'; latest: string }

/** Newer on the server means an update. The same or an older release (a rolled-back release, a dev build) means up to date. */
export function decideUpdate(installed: unknown, release: ReleaseInfo): CheckOutcome {
  const c = compareVersions(release.version, installed)
  if (c === null) throw new UpdateError('bad_version')
  return c === 1 ? { kind: 'available', release } : { kind: 'upToDate', latest: release.version }
}

// ---- state ----

export type UpdateState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'upToDate'; latest: string }
  | { phase: 'available'; release: ReleaseInfo }
  | { phase: 'downloading'; release: ReleaseInfo; received: number; total: number | null }
  | { phase: 'ready'; release: ReleaseInfo; fileUri: string }
  | { phase: 'error'; kind: UpdateErrorKind; message: string; release: ReleaseInfo | null; fileUri: string | null }

export type UpdateEvent =
  | { type: 'check_start' }
  | { type: 'check_done'; outcome: CheckOutcome }
  | { type: 'check_failed'; error: UpdateError }
  | { type: 'download_start' }
  | { type: 'download_progress'; received: number; total: number | null }
  | { type: 'download_done'; fileUri: string }
  | { type: 'download_failed'; error: UpdateError }
  | { type: 'install_failed'; error: UpdateError }
  | { type: 'install_retry' }
  | { type: 'reset' }

export const INITIAL_STATE: UpdateState = { phase: 'idle' }

/** The release the current state is about, if any. */
export const releaseOf = (s: UpdateState): ReleaseInfo | null => ('release' in s ? s.release : null)

/** A transition that makes no sense for the current state (a progress tick after the download failed) is ignored. */
export function updateReducer(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event.type) {
    case 'check_start':
      // Checking while a download is running would throw the progress away.
      return state.phase === 'checking' || state.phase === 'downloading' ? state : { phase: 'checking' }
    case 'check_done':
      if (state.phase !== 'checking') return state
      return event.outcome.kind === 'available' ? { phase: 'available', release: event.outcome.release } : { phase: 'upToDate', latest: event.outcome.latest }
    case 'check_failed':
      return state.phase === 'checking' ? { phase: 'error', kind: event.error.kind, message: event.error.message, release: null, fileUri: null } : state
    case 'download_start': {
      const release = releaseOf(state)
      return release && (state.phase === 'available' || state.phase === 'error' || state.phase === 'ready') ? { phase: 'downloading', release, received: 0, total: release.apkSize } : state
    }
    case 'download_progress':
      return state.phase === 'downloading' ? { ...state, received: Math.max(0, event.received), total: event.total && event.total > 0 ? event.total : state.total } : state
    case 'download_done':
      return state.phase === 'downloading' ? { phase: 'ready', release: state.release, fileUri: event.fileUri } : state
    case 'download_failed':
      return state.phase === 'downloading' ? { phase: 'error', kind: event.error.kind, message: event.error.message, release: state.release, fileUri: null } : state
    case 'install_failed':
      return state.phase === 'ready' ? { phase: 'error', kind: event.error.kind, message: event.error.message, release: state.release, fileUri: state.fileUri } : state
    case 'install_retry':
      // Trying the installer again after it failed to open: the downloaded file is still there.
      return state.phase === 'error' && state.release && state.fileUri ? { phase: 'ready', release: state.release, fileUri: state.fileUri } : state
    case 'reset':
      return state.phase === 'downloading' ? state : INITIAL_STATE
  }
}

/** What the "try again" button does after a failure. */
export function retryAction(state: UpdateState): 'check' | 'download' | 'install' {
  if (state.phase !== 'error' || !state.release) return 'check'
  if (state.kind === 'install' && state.fileUri) return 'install'
  return state.kind === 'download' ? 'download' : 'check'
}

/** 0 to 100, or null when the size is not known (an indeterminate bar). */
export function downloadPercent(received: number, total: number | null): number | null {
  if (!total || total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((received / total) * 100)))
}

/** A download that ended short of the size the release promised is cut off, not done. */
export const isCompleteDownload = (bytes: number | null, expected: number | null) => bytes !== null && bytes > 0 && (expected === null || bytes === expected)

// ---- saved preferences and the once-a-day rule ----

export interface UpdatePrefs {
  autoCheck: boolean
  /** Epoch ms of the last check that reached the server. */
  lastCheckedAt: number | null
}
export const DEFAULT_PREFS: UpdatePrefs = { autoCheck: true, lastCheckedAt: null }
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/** Reads saved JSON; a missing, damaged or odd value falls back to the defaults field by field. */
export function parsePrefs(raw: string | null | undefined): UpdatePrefs {
  if (!raw) return DEFAULT_PREFS
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    return {
      autoCheck: typeof v.autoCheck === 'boolean' ? v.autoCheck : DEFAULT_PREFS.autoCheck,
      lastCheckedAt: typeof v.lastCheckedAt === 'number' && Number.isFinite(v.lastCheckedAt) && v.lastCheckedAt > 0 ? v.lastCheckedAt : null,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

/** At most once a day. A clock set back (last check "in the future") counts as due, so it cannot block checks for good. */
export function shouldAutoCheck(prefs: UpdatePrefs, now: number): boolean {
  if (!prefs.autoCheck) return false
  if (prefs.lastCheckedAt === null) return true
  const age = now - prefs.lastCheckedAt
  return age < 0 || age >= AUTO_CHECK_INTERVAL_MS
}

// ---- what the screen says ----

export type UpdateAction = 'check' | 'download' | 'install' | 'retry'
export interface StateView {
  title: string
  detail: string
  tone: 'neutral' | 'success' | 'primary' | 'danger'
  /** Null while something is running: there is nothing to press. */
  action: { label: string; action: UpdateAction; ghost?: boolean } | null
  /** 0 to 100 for a bar, or 'indeterminate'; null for no bar. */
  progress: number | 'indeterminate' | null
}

export function describeState(state: UpdateState, installed: string): StateView {
  switch (state.phase) {
    case 'idle':
      return { title: `Version ${installed}`, detail: 'Check if a newer version is available.', tone: 'neutral', action: { label: 'Check for updates', action: 'check' }, progress: null }
    case 'checking':
      return { title: 'Checking…', detail: 'Looking for a newer version.', tone: 'neutral', action: null, progress: 'indeterminate' }
    case 'upToDate':
      return { title: 'You are up to date', detail: `Version ${installed} is the newest.`, tone: 'success', action: { label: 'Check again', action: 'check', ghost: true }, progress: null }
    case 'available': {
      const size = formatBytes(state.release.apkSize)
      return { title: `Version ${state.release.version} is available`, detail: `You have ${installed}.${size ? ` The download is ${size}.` : ''}`, tone: 'primary', action: { label: 'Download and install', action: 'download' }, progress: null }
    }
    case 'downloading': {
      const pct = downloadPercent(state.received, state.total)
      const of = state.total ? ` of ${formatBytes(state.total)}` : ''
      return { title: `Downloading ${state.release.version}…`, detail: `${formatBytes(state.received)}${of}${pct === null ? '' : ` (${pct}%)`}`, tone: 'primary', action: null, progress: pct ?? 'indeterminate' }
    }
    case 'ready':
      return { title: 'Ready to install', detail: 'Android will ask you to confirm. Your data stays on your account.', tone: 'primary', action: { label: 'Install', action: 'install' }, progress: null }
    case 'error': {
      const label = state.kind === 'install' ? 'Open installer again' : 'Try again'
      return { title: state.kind === 'offline' ? 'You are offline' : 'Update problem', detail: state.message, tone: 'danger', action: { label, action: 'retry' }, progress: null }
    }
  }
}

// ---- text ----

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes === 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0)} MB`
}

/** "Never", "Just now", "5 min ago", "3 h ago", "Yesterday", or a date. */
export function formatLastChecked(at: number | null, now: number): string {
  if (at === null) return 'Never'
  const age = now - at
  if (age < 0 || age < 60_000) return 'Just now'
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} min ago`
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} h ago`
  if (age < 2 * 86_400_000) return 'Yesterday'
  const d = new Date(at)
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]} ${d.getFullYear()}`
}

/** Release notes as a short plain preview: markdown marks and blank runs removed, cut at a word. */
export function notesPreview(notes: string, max = 400): string {
  const plain = notes.replace(/\r/g, '').replace(/^#{1,6}\s*/gm, '').replace(/^\s*[-*]\s+/gm, '• ').replace(/[*_`]/g, '').replace(/\n{3,}/g, '\n\n').trim()
  if (plain.length <= max) return plain
  const cut = plain.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40))}…`
}
