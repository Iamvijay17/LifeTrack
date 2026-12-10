import { describe, expect, it, vi } from 'vitest'
import {
  AUTO_CHECK_INTERVAL_MS, DEFAULT_PREFS, INITIAL_STATE, UpdateError, compareVersions, decideUpdate, describeState, downloadPercent, formatBytes, formatLastChecked, isCompleteDownload,
  isTrustedApkUrl, normalizeVersion, notesPreview, parsePrefs, parseRelease, parseVersion, retryAction, shouldAutoCheck, updateReducer,
  type ReleaseInfo, type UpdateEvent, type UpdateState,
} from '../src/features/appUpdate/core'
import { PREFS_KEY, checkForUpdate, fetchLatestRelease, loadPrefs, savePrefs, type FetchLike } from '../src/features/appUpdate/service'

const REPO = 'Iamvijay17/LifeTrack'
const apk = (v: string, over: Record<string, unknown> = {}) => ({ name: `LifeTrack-${v}.apk`, size: 62_000_000, browser_download_url: `https://github.com/${REPO}/releases/download/v${v}/LifeTrack-${v}.apk`, ...over })
const feed = (v: string, over: Record<string, unknown> = {}) => ({ tag_name: `v${v}`, body: '## Fixes\n* Better **sleep** chart', published_at: '2026-12-01T10:00:00Z', html_url: `https://github.com/${REPO}/releases/tag/v${v}`, assets: [apk(v)], ...over })
const release = (v = '2.9.8', over: Partial<ReleaseInfo> = {}): ReleaseInfo => ({ ...parseRelease(feed(v), REPO), ...over })
const reply = (status: number, body: unknown): FetchLike => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })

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

describe('parseRelease', () => {
  it('reads the version, APK link, size and notes', () => {
    const r = parseRelease(feed('2.9.8'), REPO)
    expect(r).toMatchObject({ version: '2.9.8', tag: 'v2.9.8', apkName: 'LifeTrack-2.9.8.apk', apkSize: 62_000_000, publishedAt: '2026-12-01T10:00:00Z' })
    expect(r.apkUrl).toBe(`https://github.com/${REPO}/releases/download/v2.9.8/LifeTrack-2.9.8.apk`)
  })
  it('falls back to a release page link and no size', () => {
    const r = parseRelease(feed('2.9.8', { html_url: undefined, assets: [apk('2.9.8', { size: 0 })], published_at: undefined }), REPO)
    expect(r.pageUrl).toBe(`https://github.com/${REPO}/releases/tag/v2.9.8`)
    expect(r.apkSize).toBeNull()
    expect(r.publishedAt).toBeNull()
  })
  it('picks the APK among other assets', () => {
    const r = parseRelease(feed('2.9.8', { assets: [{ name: 'notes.txt', browser_download_url: `https://github.com/${REPO}/releases/download/v2.9.8/notes.txt` }, apk('2.9.8')] }), REPO)
    expect(r.apkName).toBe('LifeTrack-2.9.8.apk')
  })
  it.each([null, 'x', 5, {}, { tag_name: 'nightly', assets: [] }])('rejects a non-release answer %j', (j) => {
    expect(() => parseRelease(j, REPO)).toThrow(expect.objectContaining({ kind: 'bad_response' }))
  })
  it('says there is no release when there is no APK, or it is a draft or pre-release', () => {
    for (const j of [feed('2.9.8', { assets: [] }), feed('2.9.8', { assets: undefined }), feed('2.9.8', { draft: true }), feed('2.9.8', { prerelease: true })]) {
      expect(() => parseRelease(j, REPO)).toThrow(expect.objectContaining({ kind: 'no_release' }))
    }
  })
  it('never accepts an APK link that is not this repository’s own release download', () => {
    expect(isTrustedApkUrl(`https://github.com/${REPO}/releases/download/v1/a.apk`, REPO)).toBe(true)
    for (const url of ['http://github.com/Iamvijay17/LifeTrack/releases/download/v1/a.apk', 'https://evil.example/Iamvijay17/LifeTrack/releases/download/v1/a.apk', 'https://github.com/other/LifeTrack/releases/download/v1/a.apk', '']) {
      expect(isTrustedApkUrl(url, REPO)).toBe(false)
      expect(() => parseRelease(feed('2.9.8', { assets: [apk('2.9.8', { browser_download_url: url })] }), REPO)).toThrow(expect.objectContaining({ kind: 'no_release' }))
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
    const s = run([{ type: 'check_start' }, { type: 'check_done', outcome: { kind: 'available', release: r } }, { type: 'download_start' }, { type: 'download_progress', received: 31_000_000, total: 62_000_000 }])
    expect(s).toEqual({ phase: 'downloading', release: r, received: 31_000_000, total: 62_000_000 })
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
    expect(updateReducer(failed, { type: 'download_start' })).toMatchObject({ phase: 'downloading', received: 0, total: 62_000_000 })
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
    expect(d).toMatchObject({ received: 0, total: 62_000_000 })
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
      expect(v.action !== null || v.progress !== null).toBe(true)
    }
  })
  it('shows the sizes and the percentage while downloading', () => {
    const v = describeState({ phase: 'downloading', release: r, received: 31_000_000, total: 62_000_000 }, '2.9.7')
    expect(v).toMatchObject({ progress: 50, action: null })
    expect(v.detail).toContain('50%')
    expect(describeState({ phase: 'downloading', release: r, received: 0, total: null }, '2.9.7')).toMatchObject({ progress: 'indeterminate', detail: '0 KB' })
  })
  it('names the new and the installed version', () => {
    const v = describeState({ phase: 'available', release: r }, '2.9.7')
    expect(v.title).toBe('Version 2.9.8 is available')
    expect(v.detail).toContain('You have 2.9.7')
    expect(v.action).toEqual({ label: 'Download and install', action: 'download' })
    expect(describeState({ phase: 'available', release: { ...r, apkSize: null } }, '2.9.7').detail).toBe('You have 2.9.7.')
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
    expect(isCompleteDownload(62_000_000, 62_000_000)).toBe(true)
    expect(isCompleteDownload(10, 62_000_000)).toBe(false)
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
    expect(formatBytes(62_000_000)).toBe('59.1 MB')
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
  it('shortens release notes without markdown marks', () => {
    expect(notesPreview('## Fixes\n* Better **sleep** chart')).toBe('Fixes\n• Better sleep chart')
    const long = `${'word '.repeat(200)}`
    const out = notesPreview(long, 100)
    expect(out.length).toBeLessThanOrEqual(101)
    expect(out.endsWith('…')).toBe(true)
    expect(notesPreview('')).toBe('')
  })
})

describe('fetchLatestRelease and checkForUpdate', () => {
  it('finds a newer release', async () => {
    const out = await checkForUpdate('2.9.7', REPO, reply(200, feed('2.9.8')))
    expect(out).toMatchObject({ kind: 'available', release: { version: '2.9.8' } })
  })
  it('says up to date on the same version', async () => expect(await checkForUpdate('2.9.8', REPO, reply(200, feed('2.9.8')))).toEqual({ kind: 'upToDate', latest: '2.9.8' }))
  it('asks the right address with a JSON accept header', async () => {
    const f = vi.fn(reply(200, feed('2.9.8')))
    await fetchLatestRelease(REPO, f)
    expect(f).toHaveBeenCalledWith(`https://api.github.com/repos/${REPO}/releases/latest`, expect.objectContaining({ headers: { Accept: 'application/vnd.github+json' } }))
  })
  it('maps a network failure to offline', async () => {
    const f: FetchLike = async () => { throw new TypeError('Network request failed') }
    await expect(fetchLatestRelease(REPO, f)).rejects.toMatchObject({ kind: 'offline' })
  })
  it('maps a request that never answers to a timeout', async () => {
    const f: FetchLike = (_u, init) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    await expect(fetchLatestRelease(REPO, f, 20)).rejects.toMatchObject({ kind: 'timeout' })
  })
  it.each([[404, 'no_release'], [403, 'rate_limited'], [429, 'rate_limited'], [500, 'server'], [503, 'server'], [400, 'bad_response']] as const)('maps HTTP %i to %s', async (status, kind) => {
    await expect(fetchLatestRelease(REPO, reply(status, {}))).rejects.toMatchObject({ kind })
  })
  it('maps an unreadable body to bad_response', async () => {
    const f: FetchLike = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <') } })
    await expect(fetchLatestRelease(REPO, f)).rejects.toMatchObject({ kind: 'bad_response' })
  })
  it('reports a missing local version', async () => {
    await expect(checkForUpdate('', REPO, reply(200, feed('2.9.8')))).rejects.toMatchObject({ kind: 'bad_version' })
  })
  it('every error kind has a plain message', () => {
    for (const kind of ['offline', 'timeout', 'rate_limited', 'server', 'bad_response', 'no_release', 'bad_version', 'download', 'install'] as const) {
      expect(new UpdateError(kind).message.length).toBeGreaterThan(10)
    }
    expect(new UpdateError('no_release', 'custom').message).toBe('custom')
  })
})
