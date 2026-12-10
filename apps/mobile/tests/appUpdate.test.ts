import { describe, expect, it, vi } from 'vitest'
import {
  AUTO_CHECK_INTERVAL_MS, DEFAULT_PREFS, INITIAL_STATE, UpdateError, checksumMatches, compareVersions, decideUpdate, describeState, downloadPercent, formatBytes, formatLastChecked, isCompleteDownload,
  normalizeVersion, parseManifest, parsePrefs, parseVersion, retryAction, shouldAutoCheck, updateReducer, verifyDownload,
  type ReleaseInfo, type UpdateErrorKind, type UpdateEvent, type UpdateState,
} from '../src/features/appUpdate/core'
import { PREFS_KEY, apkUrl, checkForUpdate, classifyFailure, fetchJson, loadPrefs, savePrefs, type UpdateBackend } from '../src/features/appUpdate/service'
import { BUCKET, supabaseBackend, type SupabaseLike } from '../src/features/appUpdate/backend'

const SHA = 'ab'.repeat(32)
const manifest = (v: string, over: Record<string, unknown> = {}) => ({ version: v, apk: `LifeTrack-${v}.apk`, sha256: SHA, size: 36_000_000, builtAt: '2026-12-10T10:00:00Z', commit: 'abc1234', ...over })
const release = (v = '2.9.8', over: Partial<ReleaseInfo> = {}): ReleaseInfo => ({ ...parseManifest(manifest(v)), ...over })

describe('versions', () => {
  it('reads plain, v-prefixed, short and pre-release versions', () => {
    expect(parseVersion('2.9.7')).toEqual([2, 9, 7])
    expect(parseVersion('v2.10.0')).toEqual([2, 10, 0])
    expect(parseVersion('3')).toEqual([3, 0, 0])
    expect(parseVersion('2.9-rc.1')).toEqual([2, 9, 0])
    expect(parseVersion(' 1.2.3 ')).toEqual([1, 2, 3])
  })
  it.each([undefined, null, 42, '', 'latest', '1.x', '1..2', 'v', '1.2.3.4'])('rejects %j', (v) => expect(parseVersion(v)).toBeNull())
  it('compares numbers, not text (2.10.0 is newer than 2.9.9)', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1)
    expect(compareVersions('2.9.7', '2.9.8')).toBe(-1)
    expect(compareVersions('v2.9', '2.9.0')).toBe(0)
    expect(compareVersions('3.0.0', '2.99.99')).toBe(1)
  })
  it('returns null when either side is unreadable', () => {
    expect(compareVersions('abc', '1.0.0')).toBeNull()
    expect(compareVersions('1.0.0', undefined)).toBeNull()
  })
  it('normalizes to one form', () => {
    expect(normalizeVersion('v2.9')).toBe('2.9.0')
    expect(normalizeVersion('nope')).toBeNull()
  })
})

describe('parseManifest (latest.json)', () => {
  it('reads the version, APK name, checksum and size', () => {
    expect(parseManifest(manifest('2.9.8'))).toEqual({ version: '2.9.8', apkName: 'LifeTrack-2.9.8.apk', apkSize: 36_000_000, sha256: SHA, builtAt: '2026-12-10T10:00:00Z' })
  })
  it('lowercases a checksum and tolerates a missing build time', () => {
    expect(parseManifest(manifest('2.9.8', { sha256: SHA.toUpperCase(), builtAt: undefined }))).toMatchObject({ sha256: SHA, builtAt: null })
  })
  it.each([null, 'x', 5, [], {}, manifest('2.9.8', { version: 'nightly' }), manifest('2.9.8', { sha256: 'abc' }), manifest('2.9.8', { sha256: 'zz'.repeat(32) }), manifest('2.9.8', { size: 0 }), manifest('2.9.8', { size: '36' }), manifest('2.9.8', { size: 1.5 }), manifest('2.9.8', { apk: undefined })])('rejects %j', (j) => {
    expect(() => parseManifest(j)).toThrow(expect.objectContaining({ kind: 'bad_response' }))
  })
  it('only accepts a plain APK file name that matches the version, so it can only point inside the bucket', () => {
    for (const apk of ['../LifeTrack-2.9.8.apk', 'folder/LifeTrack-2.9.8.apk', 'https://evil.example/LifeTrack-2.9.8.apk', 'evil.apk', 'LifeTrack-2.9.8.apk.json', 'LifeTrack-2.9.7.apk']) {
      expect(() => parseManifest(manifest('2.9.8', { apk }))).toThrow(expect.objectContaining({ kind: 'bad_response' }))
    }
  })
})

describe('decideUpdate', () => {
  it('offers a newer release', () => expect(decideUpdate('2.9.7', release('2.9.8'))).toMatchObject({ kind: 'available' }))
  it('is up to date on the same version', () => expect(decideUpdate('2.9.8', release('2.9.8'))).toEqual({ kind: 'upToDate', latest: '2.9.8' }))
  it('is up to date when this app is newer than the release (a dev build, or a rolled-back release)', () => expect(decideUpdate('2.9.9', release('2.9.8'))).toEqual({ kind: 'upToDate', latest: '2.9.8' }))
  it('fails clearly when this app has no readable version', () => expect(() => decideUpdate('', release())).toThrow(expect.objectContaining({ kind: 'bad_version' })))
})

describe('state machine', () => {
  const run = (events: UpdateEvent[], from: UpdateState = INITIAL_STATE) => events.reduce(updateReducer, from)
  const r = release('2.9.8')
  const err = (kind: UpdateError['kind']) => new UpdateError(kind)

  it('goes check -> available -> download -> ready', () => {
    const s = run([{ type: 'check_start' }, { type: 'check_done', outcome: { kind: 'available', release: r } }, { type: 'download_start' }, { type: 'download_progress', received: 18_000_000, total: 36_000_000 }])
    expect(s).toEqual({ phase: 'downloading', release: r, received: 18_000_000, total: 36_000_000 })
    expect(updateReducer(s, { type: 'download_done', fileUri: 'file:///c/a.apk' })).toEqual({ phase: 'ready', release: r, fileUri: 'file:///c/a.apk' })
  })
  it('goes check -> up to date', () => {
    expect(run([{ type: 'check_start' }, { type: 'check_done', outcome: { kind: 'upToDate', latest: '2.9.7' } }])).toEqual({ phase: 'upToDate', latest: '2.9.7' })
  })
  it('a failed check keeps the error kind and wording', () => {
    expect(run([{ type: 'check_start' }, { type: 'check_failed', error: err('offline') }])).toEqual({ phase: 'error', kind: 'offline', message: 'No internet. Connect and try again.', release: null, fileUri: null })
  })
  it('does not restart a check during a check or a download', () => {
    const checking = run([{ type: 'check_start' }])
    expect(updateReducer(checking, { type: 'check_start' })).toBe(checking)
    const downloading = run([{ type: 'check_start' }, { type: 'check_done', outcome: { kind: 'available', release: r } }, { type: 'download_start' }])
    expect(updateReducer(downloading, { type: 'check_start' })).toBe(downloading)
    expect(updateReducer(downloading, { type: 'reset' })).toBe(downloading)
  })
  it('a download failure keeps the release so the person can retry it', () => {
    const failed = run([{ type: 'download_start' }, { type: 'download_failed', error: err('download') }], { phase: 'available', release: r })
    expect(failed).toMatchObject({ phase: 'error', kind: 'download', release: r, fileUri: null })
    expect(retryAction(failed)).toBe('download')
    expect(updateReducer(failed, { type: 'download_start' })).toMatchObject({ phase: 'downloading', received: 0, total: 36_000_000 })
  })
  it('an installer failure keeps the file and retries the install, not the download', () => {
    const failed = run([{ type: 'install_failed', error: err('install') }], { phase: 'ready', release: r, fileUri: 'file:///c/a.apk' })
    expect(failed).toMatchObject({ phase: 'error', kind: 'install', fileUri: 'file:///c/a.apk' })
    expect(retryAction(failed)).toBe('install')
    expect(updateReducer(failed, { type: 'install_retry' })).toEqual({ phase: 'ready', release: r, fileUri: 'file:///c/a.apk' })
  })
  it('a failed check retries the check', () => {
    expect(retryAction(run([{ type: 'check_start' }, { type: 'check_failed', error: err('server') }]))).toBe('check')
    expect(retryAction(INITIAL_STATE)).toBe('check')
  })
  it('ignores events that do not fit the state', () => {
    for (const e of [{ type: 'check_done', outcome: { kind: 'upToDate', latest: '1.0.0' } }, { type: 'check_failed', error: err('offline') }, { type: 'download_progress', received: 5, total: 9 }, { type: 'download_done', fileUri: 'x' }, { type: 'download_failed', error: err('download') }, { type: 'install_failed', error: err('install') }, { type: 'install_retry' }, { type: 'download_start' }] as UpdateEvent[]) {
      expect(updateReducer(INITIAL_STATE, e)).toBe(INITIAL_STATE)
    }
  })
  it('keeps the size from the release when the server reports none, and never goes below zero', () => {
    const d = run([{ type: 'download_start' }, { type: 'download_progress', received: -5, total: null }], { phase: 'available', release: r })
    expect(d).toMatchObject({ received: 0, total: 36_000_000 })
  })
  it('reset returns to idle', () => expect(run([{ type: 'reset' }], { phase: 'upToDate', latest: '1.0.0' })).toEqual(INITIAL_STATE))
})

describe('describeState', () => {
  const r = release('2.9.8')
  it('has a button or a progress bar for every state', () => {
    const states: UpdateState[] = [
      INITIAL_STATE, { phase: 'checking' }, { phase: 'upToDate', latest: '2.9.7' }, { phase: 'available', release: r }, { phase: 'downloading', release: r, received: 0, total: null },
      { phase: 'ready', release: r, fileUri: 'f' }, { phase: 'error', kind: 'offline', message: 'x', release: null, fileUri: null },
    ]
    for (const s of states) {
      const v = describeState(s, '2.9.7')
      expect(v.title).toBeTruthy()
      expect(v.action !== null || v.progress !== null || (s.phase === 'error' && s.kind === 'not_admin')).toBe(true)
    }
  })
  it('shows the sizes and the percentage while downloading', () => {
    const v = describeState({ phase: 'downloading', release: r, received: 18_000_000, total: 36_000_000 }, '2.9.7')
    expect(v).toMatchObject({ progress: 50, action: null })
    expect(v.detail).toContain('50%')
    expect(describeState({ phase: 'downloading', release: r, received: 0, total: null }, '2.9.7')).toMatchObject({ progress: 'indeterminate', detail: '0 KB' })
  })
  it('names the new and the installed version', () => {
    const v = describeState({ phase: 'available', release: r }, '2.9.7')
    expect(v.title).toBe('Version 2.9.8 is available')
    expect(v.detail).toContain('You have 2.9.7')
    expect(v.action).toEqual({ label: 'Download and install', action: 'download' })
    expect(v.detail).toContain('34.3 MB')
  })
  it('says an account without update access has nothing to retry, and a signed-out one is asked to sign in', () => {
    const notAdmin = describeState({ phase: 'error', kind: 'not_admin', message: 'Updates are not available for this account.', release: null, fileUri: null }, '2.9.7')
    expect(notAdmin).toMatchObject({ title: 'Updates are not available', detail: 'Updates are not available for this account.', action: null, progress: null, tone: 'neutral' })
    expect(describeState({ phase: 'error', kind: 'not_signed_in', message: 'Sign in to check for updates.', release: null, fileUri: null }, '2.9.7').title).toBe('Sign in first')
  })
  it('explains a checksum mismatch and offers a new download', () => {
    const v = describeState({ phase: 'error', kind: 'checksum', message: 'x', release: r, fileUri: null }, '2.9.7')
    expect(v).toMatchObject({ title: 'The file did not match', tone: 'danger', action: { label: 'Try again', action: 'retry' } })
    expect(retryAction({ phase: 'error', kind: 'checksum', message: 'x', release: r, fileUri: null })).toBe('download')
  })
  it('says offline in plain words and offers a retry; an installer problem offers the installer again', () => {
    expect(describeState({ phase: 'error', kind: 'offline', message: 'No internet.', release: null, fileUri: null }, '1.0.0')).toMatchObject({ title: 'You are offline', tone: 'danger', action: { label: 'Try again', action: 'retry' } })
    expect(describeState({ phase: 'error', kind: 'install', message: 'x', release: r, fileUri: 'f' }, '1.0.0').action?.label).toBe('Open installer again')
  })
})

describe('downloads', () => {
  it('computes a percentage, or none when the size is unknown', () => {
    expect(downloadPercent(1, 4)).toBe(25)
    expect(downloadPercent(5, 4)).toBe(100)
    expect(downloadPercent(-1, 4)).toBe(0)
    expect(downloadPercent(1, null)).toBeNull()
    expect(downloadPercent(1, 0)).toBeNull()
  })
  it('treats a short or empty file as cut off', () => {
    expect(isCompleteDownload(36_000_000, 36_000_000)).toBe(true)
    expect(isCompleteDownload(10, 36_000_000)).toBe(false)
    expect(isCompleteDownload(0, null)).toBe(false)
    expect(isCompleteDownload(null, null)).toBe(false)
    expect(isCompleteDownload(123, null)).toBe(true)
  })
})

describe('the once-a-day check', () => {
  const NOW = 1_800_000_000_000
  it('runs when never checked and the switch is on', () => expect(shouldAutoCheck(DEFAULT_PREFS, NOW)).toBe(true))
  it('never runs when the switch is off', () => expect(shouldAutoCheck({ autoCheck: false, lastCheckedAt: null }, NOW)).toBe(false))
  it('waits until 24 hours have passed', () => {
    expect(shouldAutoCheck({ autoCheck: true, lastCheckedAt: NOW - AUTO_CHECK_INTERVAL_MS + 1 }, NOW)).toBe(false)
    expect(shouldAutoCheck({ autoCheck: true, lastCheckedAt: NOW - AUTO_CHECK_INTERVAL_MS }, NOW)).toBe(true)
  })
  it('a clock set back does not block checks forever', () => expect(shouldAutoCheck({ autoCheck: true, lastCheckedAt: NOW + 5 * AUTO_CHECK_INTERVAL_MS }, NOW)).toBe(true))
})

describe('saved preferences', () => {
  it('reads saved values', () => expect(parsePrefs('{"autoCheck":false,"lastCheckedAt":1700000000000}')).toEqual({ autoCheck: false, lastCheckedAt: 1_700_000_000_000 }))
  it.each([null, undefined, '', '{oops', '[]', 'null', '{"autoCheck":"no","lastCheckedAt":"x"}', '{"lastCheckedAt":-4}'])('falls back to the defaults for %j', (raw) => expect(parsePrefs(raw as string)).toEqual(DEFAULT_PREFS))
  it('keeps the good field when the other is damaged', () => expect(parsePrefs('{"autoCheck":false,"lastCheckedAt":"x"}')).toEqual({ autoCheck: false, lastCheckedAt: null }))
  it('loads and saves through a store, and survives a store that throws', async () => {
    const data = new Map<string, string>()
    const store = { getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => { data.set(k, v) } }
    await savePrefs(store, { autoCheck: false, lastCheckedAt: 5 })
    expect(data.has(PREFS_KEY)).toBe(true)
    expect(await loadPrefs(store)).toEqual({ autoCheck: false, lastCheckedAt: 5 })
    const broken = { getItem: async () => { throw new Error('disk') }, setItem: async () => { throw new Error('disk') } }
    expect(await loadPrefs(broken)).toEqual(DEFAULT_PREFS)
    await expect(savePrefs(broken, DEFAULT_PREFS)).resolves.toBeUndefined()
  })
})

describe('text helpers', () => {
  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 KB')
    expect(formatBytes(500)).toBe('1 KB')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(36_000_000)).toBe('34.3 MB')
    expect(formatBytes(200 * 1024 * 1024)).toBe('200 MB')
    expect(formatBytes(null)).toBe('')
    expect(formatBytes(-1)).toBe('')
  })
  it('formats the last check time', () => {
    const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime()
    expect(formatLastChecked(null, NOW)).toBe('Never')
    expect(formatLastChecked(NOW - 10_000, NOW)).toBe('Just now')
    expect(formatLastChecked(NOW + 10_000, NOW)).toBe('Just now')
    expect(formatLastChecked(NOW - 5 * 60_000, NOW)).toBe('5 min ago')
    expect(formatLastChecked(NOW - 3 * 3_600_000, NOW)).toBe('3 h ago')
    expect(formatLastChecked(NOW - 30 * 3_600_000, NOW)).toBe('Yesterday')
    expect(formatLastChecked(new Date(2026, 10, 1, 9).getTime(), NOW)).toBe('1 Nov 2026')
  })
})

describe('verifying a download', () => {
  it('compares checksums without caring about case or spaces, and needs a real one', () => {
    expect(checksumMatches(SHA, SHA)).toBe(true)
    expect(checksumMatches(` ${SHA.toUpperCase()}\n`, SHA)).toBe(true)
    expect(checksumMatches('cd'.repeat(32), SHA)).toBe(false)
    expect(checksumMatches(null, SHA)).toBe(false)
    expect(checksumMatches(undefined, SHA)).toBe(false)
    expect(checksumMatches('', '')).toBe(false)
    expect(checksumMatches('abc', 'abc')).toBe(false)
  })
  const base = { bytes: 36_000_000, expectedSize: 36_000_000, sha256: SHA, expectedSha256: SHA }
  it('accepts a full-size file with the right checksum', () => expect(verifyDownload(base)).toBe('ok'))
  it('calls a short, empty or unreadable file a failed download (not a mismatch)', () => {
    expect(verifyDownload({ ...base, bytes: 10 })).toBe('download')
    expect(verifyDownload({ ...base, bytes: 0 })).toBe('download')
    expect(verifyDownload({ ...base, bytes: null })).toBe('download')
    expect(verifyDownload({ ...base, bytes: 40_000_000 })).toBe('download')
  })
  it('calls a full-size file with the wrong or missing checksum a mismatch', () => {
    expect(verifyDownload({ ...base, sha256: 'cd'.repeat(32) })).toBe('checksum')
    expect(verifyDownload({ ...base, sha256: null })).toBe('checksum')
  })
})

/** A scripted backend: each method returns what the test gives it, and records its calls. */
function backend(over: Partial<UpdateBackend> = {}): UpdateBackend & { calls: string[] } {
  const calls: string[] = []
  const b: UpdateBackend = {
    session: async () => { calls.push('session'); return 'user-1' },
    isAdmin: async () => { calls.push('isAdmin'); return true },
    signedUrl: async (name) => { calls.push(`sign:${name}`); return `https://x.supabase.co/signed/${name}?token=t` },
    getJson: async () => { calls.push('getJson'); return manifest('2.9.8') },
    ...over,
  }
  return Object.assign(b, { calls })
}

describe('checkForUpdate', () => {
  it('finds a newer version: session, administrator check, a signed URL for latest.json, then the file', async () => {
    const b = backend()
    expect(await checkForUpdate('2.9.7', b)).toMatchObject({ kind: 'available', release: { version: '2.9.8', apkName: 'LifeTrack-2.9.8.apk' } })
    expect(b.calls).toEqual(['session', 'isAdmin', 'sign:latest.json', 'getJson'])
  })
  it('says up to date on the same or a newer installed version', async () => {
    expect(await checkForUpdate('2.9.8', backend())).toEqual({ kind: 'upToDate', latest: '2.9.8' })
    expect(await checkForUpdate('3.0.0', backend())).toEqual({ kind: 'upToDate', latest: '2.9.8' })
  })
  it('stops at "not signed in" without asking anything else', async () => {
    const calls: string[] = []
    const b = backend({ session: async () => { calls.push('session'); return null } })
    await expect(checkForUpdate('2.9.7', b)).rejects.toMatchObject({ kind: 'not_signed_in' })
    expect(calls).toEqual(['session'])
    expect(b.calls).toEqual([])
  })
  it('stops at "not an administrator" without asking for any file', async () => {
    const b = backend({ isAdmin: async () => false })
    await expect(checkForUpdate('2.9.7', b)).rejects.toMatchObject({ kind: 'not_admin', message: 'Updates are not available for this account.' })
    expect(b.calls).toEqual(['session'])
  })
  it('passes on offline, nothing published, and an unreadable latest.json', async () => {
    await expect(checkForUpdate('2.9.7', backend({ isAdmin: async () => { throw new UpdateError('offline') } }))).rejects.toMatchObject({ kind: 'offline' })
    await expect(checkForUpdate('2.9.7', backend({ signedUrl: async () => { throw new UpdateError('no_release') } }))).rejects.toMatchObject({ kind: 'no_release' })
    await expect(checkForUpdate('2.9.7', backend({ getJson: async () => ({ version: '2.9.8' }) }))).rejects.toMatchObject({ kind: 'bad_response' })
  })
  it('reports a missing local version', async () => {
    await expect(checkForUpdate('', backend())).rejects.toMatchObject({ kind: 'bad_version' })
  })
  it('asks for a fresh signed URL for the APK of the release', async () => {
    const b = backend()
    expect(await apkUrl(release('2.9.8'), b)).toBe('https://x.supabase.co/signed/LifeTrack-2.9.8.apk?token=t')
    expect(b.calls).toEqual(['sign:LifeTrack-2.9.8.apk'])
  })
  it('every error kind has a plain message', () => {
    const kinds: UpdateErrorKind[] = ['offline', 'timeout', 'rate_limited', 'server', 'bad_response', 'no_release', 'bad_version', 'not_signed_in', 'not_admin', 'download', 'checksum', 'install']
    for (const kind of kinds) expect(new UpdateError(kind).message.length).toBeGreaterThan(10)
    expect(new UpdateError('no_release', 'custom').message).toBe('custom')
  })
})

describe('classifyFailure', () => {
  const kind = (e: unknown, status?: number) => classifyFailure(e, status).kind
  it('treats a failure with no HTTP answer as offline', () => {
    expect(kind(new TypeError('Network request failed'))).toBe('offline')
    expect(kind({ message: 'fetch failed' })).toBe('offline')
    expect(kind(null)).toBe('offline')
    expect(kind(undefined, 0)).toBe('offline')
  })
  it('maps HTTP statuses, from the response or from the error object', () => {
    expect(kind({}, 401)).toBe('not_signed_in')
    expect(kind({ message: 'invalid JWT: token is expired' }, 400)).toBe('not_signed_in')
    expect(kind({}, 403)).toBe('not_admin')
    expect(kind({}, 404)).toBe('no_release')
    expect(kind({ status: 400, message: 'Object not found' })).toBe('no_release')
    expect(kind({ status: 400, statusCode: '404', message: 'x' })).toBe('no_release')
    expect(kind({}, 429)).toBe('rate_limited')
    expect(kind({}, 503)).toBe('server')
    expect(kind({ status: 418 })).toBe('bad_response')
  })
  it('keeps an UpdateError as it is', () => {
    const e = new UpdateError('checksum')
    expect(classifyFailure(e)).toBe(e)
  })
})

describe('fetchJson', () => {
  const answer = (status: number, body: unknown) => async () => ({ ok: status < 300, status, json: async () => body })
  it('reads JSON', async () => expect(await fetchJson('u', answer(200, { a: 1 }))).toEqual({ a: 1 }))
  it('maps a network failure to offline and a stalled request to a timeout', async () => {
    await expect(fetchJson('u', async () => { throw new TypeError('Network request failed') })).rejects.toMatchObject({ kind: 'offline' })
    const stalled = (_u: string, init: { signal: AbortSignal }) => new Promise<never>((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))))
    await expect(fetchJson('u', stalled, 20)).rejects.toMatchObject({ kind: 'timeout' })
  })
  it('maps HTTP errors and an unreadable body', async () => {
    await expect(fetchJson('u', answer(404, {}))).rejects.toMatchObject({ kind: 'no_release' })
    await expect(fetchJson('u', answer(503, {}))).rejects.toMatchObject({ kind: 'server' })
    await expect(fetchJson('u', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x') } }))).rejects.toMatchObject({ kind: 'bad_response' })
  })
})

describe('supabaseBackend', () => {
  type Over = { session?: unknown; sessionError?: unknown; rpc?: { data?: unknown; error?: unknown; status?: number } | Error; sign?: { data?: { signedUrl: string } | null; error?: unknown; status?: number } | Error }
  function client(o: Over = {}) {
    const buckets: string[] = []
    const signs: [string, number][] = []
    const c: SupabaseLike = {
      auth: { getSession: async () => ({ data: { session: (o.session === undefined ? { user: { id: 'u1' } } : o.session) as never }, error: o.sessionError ?? null }) },
      rpc: (fn) => {
        if (fn !== 'is_platform_admin') throw new Error(`unexpected rpc ${fn}`)
        return o.rpc instanceof Error ? Promise.reject(o.rpc) : Promise.resolve({ data: true, error: null, ...o.rpc })
      },
      storage: {
        from: (bucket) => {
          buckets.push(bucket)
          return {
            createSignedUrl: async (path, secs) => {
              signs.push([path, secs])
              if (o.sign instanceof Error) throw o.sign
              return { data: { signedUrl: 'https://x/s' }, error: null, ...o.sign } as never
            },
          }
        },
      },
    }
    return { c, buckets, signs }
  }
  const noFetch = vi.fn()

  it('reads the signed-in person, and says nobody when there is no session, or the store cannot be read', async () => {
    expect(await supabaseBackend(client().c, noFetch).session()).toBe('u1')
    expect(await supabaseBackend(client({ session: null }).c, noFetch).session()).toBeNull()
    expect(await supabaseBackend(client({ sessionError: new Error('keychain') }).c, noFetch).session()).toBeNull()
  })
  it('with no Supabase settings at all, nobody can be signed in', async () => {
    await expect(supabaseBackend(null, noFetch).session()).rejects.toMatchObject({ kind: 'not_signed_in' })
  })
  it('asks the database whether this account is a platform administrator', async () => {
    expect(await supabaseBackend(client().c, noFetch).isAdmin()).toBe(true)
    expect(await supabaseBackend(client({ rpc: { data: false } }).c, noFetch).isAdmin()).toBe(false)
    expect(await supabaseBackend(client({ rpc: { data: null } }).c, noFetch).isAdmin()).toBe(false)
  })
  it('maps an administrator-check failure: offline, expired session, server', async () => {
    await expect(supabaseBackend(client({ rpc: new TypeError('Network request failed') }).c, noFetch).isAdmin()).rejects.toMatchObject({ kind: 'offline' })
    await expect(supabaseBackend(client({ rpc: { data: null, error: { message: 'TypeError: Network request failed' }, status: 0 } }).c, noFetch).isAdmin()).rejects.toMatchObject({ kind: 'offline' })
    await expect(supabaseBackend(client({ rpc: { data: null, error: { message: 'JWT expired', code: 'PGRST301' }, status: 401 } }).c, noFetch).isAdmin()).rejects.toMatchObject({ kind: 'not_signed_in' })
    await expect(supabaseBackend(client({ rpc: { data: null, error: { message: 'boom' }, status: 500 } }).c, noFetch).isAdmin()).rejects.toMatchObject({ kind: 'server' })
  })
  it('signs a URL for an object in the private bucket only', async () => {
    const k = client()
    expect(await supabaseBackend(k.c, noFetch).signedUrl('latest.json', 120)).toBe('https://x/s')
    expect(k.buckets).toEqual([BUCKET])
    expect(BUCKET).toBe('app-releases')
    expect(k.signs).toEqual([['latest.json', 120]])
  })
  it('maps signing failures: nothing there, offline, no URL returned', async () => {
    await expect(supabaseBackend(client({ sign: { data: null, error: { status: 400, message: 'Object not found' } } }).c, noFetch).signedUrl('latest.json', 1)).rejects.toMatchObject({ kind: 'no_release' })
    await expect(supabaseBackend(client({ sign: { data: null, error: { message: 'fetch failed' } } }).c, noFetch).signedUrl('latest.json', 1)).rejects.toMatchObject({ kind: 'offline' })
    await expect(supabaseBackend(client({ sign: new TypeError('Network request failed') }).c, noFetch).signedUrl('latest.json', 1)).rejects.toMatchObject({ kind: 'offline' })
    await expect(supabaseBackend(client({ sign: { data: null } }).c, noFetch).signedUrl('latest.json', 1)).rejects.toMatchObject({ kind: 'no_release' })
  })
  it('reads latest.json through the injected fetch', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => manifest('2.9.8') }))
    expect(await supabaseBackend(client().c, f).getJson('https://x/s')).toEqual(manifest('2.9.8'))
    expect(f).toHaveBeenCalledWith('https://x/s', expect.objectContaining({ signal: expect.anything() }))
  })
})
