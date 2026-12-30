import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as releaseScript from '../../../scripts/app-release.mjs'

// The script is plain JavaScript; its types are not needed here.
const { APK_NAME, BUCKET, apksToPrune, buildManifest, compareVersions, isBuildRelevant, needsBuild, publishRelease, sha256File, storageClient, withoutVersion } = releaseScript as any

const URL_ = 'https://abc.supabase.co'
const KEY = 'service-key-for-tests'

/** A tiny Storage server in memory: the REST calls the script makes, and a record of who sent what. */
function fakeStorage(initial: Record<string, string> = {}) {
  const objects = new Map<string, string | Uint8Array>(Object.entries(initial))
  const calls: { method: string; url: string; headers: Record<string, string> }[] = []
  const fetchImpl = vi.fn(async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ method, url, headers: init.headers ?? {} })
    const prefix = `${URL_}/storage/v1/object/${BUCKET}/`
    if (url.startsWith(prefix) && method === 'GET') {
      const v = objects.get(decodeURIComponent(url.slice(prefix.length)))
      return v === undefined ? new Response('{"error":"not_found"}', { status: 404 }) : new Response(typeof v === 'string' ? v : 'binary', { status: 200 })
    }
    if (url.startsWith(prefix) && method === 'POST') { objects.set(decodeURIComponent(url.slice(prefix.length)), init.body); return new Response('{}', { status: 200 }) }
    if (url === `${URL_}/storage/v1/object/list/${BUCKET}`) return new Response(JSON.stringify([...objects.keys()].map((name) => ({ name }))), { status: 200 })
    if (url === `${URL_}/storage/v1/object/${BUCKET}` && method === 'DELETE') { for (const n of JSON.parse(init.body).prefixes) objects.delete(n); return new Response('[]', { status: 200 }) }
    return new Response('unexpected', { status: 500 })
  })
  return { objects, calls, fetchImpl, client: storageClient({ url: URL_, key: KEY, fetchImpl }) }
}

let dir: string
let apk: string
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'lt-release-'))
  apk = path.join(dir, 'LifeTrack-2.9.12.apk')
  writeFileSync(apk, 'abc')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const manifestOf = (version: string, extra: object = {}) => JSON.stringify({ version, apk: `LifeTrack-${version}.apk`, sha256: 'a'.repeat(64), size: 3, builtAt: '2026-12-10T00:00:00Z', ...extra })

describe('which changes need a new APK', () => {
  it.each(['apps/mobile/app/(app)/_layout.tsx', 'apps/mobile/src/lib/x.ts', 'apps/mobile/package.json', 'packages/core/src/a.js', 'packages/data/package.json', 'pnpm-lock.yaml'])('%s does', (f) => expect(isBuildRelevant(f)).toBe(true))
  it.each(['apps/web/src/a.jsx', 'docs/NATIVE.md', 'supabase/migrations/0035_x.sql', 'apps/mobile/README.md', 'apps/mobile/tests/appUpdate.test.ts', 'apps/mobile/tests-rn/a.test.tsx', 'apps/mobile/e2e/run.mjs', 'packages/core/tests/a.test.js', 'packages/core/README.md', '.github/workflows/ci.yml', 'scripts/release-android.sh'])('%s does not', (f) => expect(isBuildRelevant(f)).toBe(false))

  it('ignores the version bump on its own', () => {
    expect(needsBuild([
      { file: 'apps/mobile/app.config.ts', before: "  name: 'X',\n  version: '2.9.11',\n", after: "  name: 'X',\n  version: '2.9.12',\n" },
      { file: 'apps/mobile/package.json', before: '{\n  "name": "m",\n  "version": "2.9.11"\n}', after: '{\n  "name": "m",\n  "version": "2.9.12"\n}' },
    ])).toBe(false)
  })
  it('sees a real change in the same file as a version bump', () => {
    expect(needsBuild([{ file: 'apps/mobile/app.config.ts', before: "  version: '2.9.11',\n  name: 'X',\n", after: "  version: '2.9.12',\n  name: 'Y',\n" }])).toBe(true)
  })
  it('sees a dependency change, a new file and a deleted file', () => {
    expect(needsBuild([{ file: 'apps/mobile/package.json', before: '{\n  "version": "1.0.0",\n  "dependencies": {}\n}', after: '{\n  "version": "1.0.0",\n  "dependencies": {"a": "1"}\n}' }])).toBe(true)
    expect(needsBuild([{ file: 'apps/mobile/src/new.ts', before: null, after: 'x' }])).toBe(true)
    expect(needsBuild([{ file: 'packages/core/src/old.js', before: 'x', after: null }])).toBe(true)
  })
  it('does not build for web, docs or tests only', () => {
    expect(needsBuild([{ file: 'apps/web/src/a.jsx', before: 'a', after: 'b' }, { file: 'docs/X.md', before: 'a', after: 'b' }, { file: 'apps/mobile/tests/a.test.ts', before: 'a', after: 'b' }])).toBe(false)
    expect(needsBuild([])).toBe(false)
  })
  it('strips only the version line', () => {
    expect(withoutVersion('apps/mobile/app.config.ts', "a\n  version: '1.2.3',\nb")).toBe("a\n  version: '',\nb")
    expect(withoutVersion('apps/web/package.json', '{\n  "version": "1.2.3"\n}')).toBe('{\n  "version": ""\n}')
    expect(withoutVersion('apps/mobile/src/a.ts', "version: '1'")).toBe("version: '1'")
  })
})

describe('manifest', () => {
  const good = { version: '2.9.12', apk: 'LifeTrack-2.9.12.apk', sha256: 'f'.repeat(64), size: 123, builtAt: '2026-12-10T10:00:00.000Z' }
  it('has the fields the app reads, and the commit when known', () => {
    expect(buildManifest(good)).toEqual(good)
    expect(buildManifest({ ...good, commit: 'abc1234' })).toEqual({ ...good, commit: 'abc1234' })
  })
  it.each([{ version: '2.9' }, { apk: '../LifeTrack-2.9.12.apk' }, { apk: 'evil.apk' }, { sha256: 'F'.repeat(64) }, { sha256: 'abc' }, { size: 0 }, { size: 1.5 }])('rejects %j', (bad) => {
    expect(() => buildManifest({ ...good, ...bad })).toThrow()
  })
  it('hashes a file the way sha256sum does', async () => {
    expect(await sha256File(apk)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') // sha256("abc")
  })
  it('names APKs LifeTrack-x.y.z.apk only', () => {
    expect(APK_NAME.test('LifeTrack-2.9.12.apk')).toBe(true)
    for (const n of ['latest.json', 'LifeTrack-2.9.apk', 'x/LifeTrack-2.9.12.apk', 'LifeTrack-2.9.12.apk.idsig']) expect(APK_NAME.test(n)).toBe(false)
  })
  it('compares versions as numbers', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBe(1)
    expect(compareVersions('2.9.9', '2.9.9')).toBe(0)
    expect(compareVersions('2.9.9', '2.9.10')).toBe(-1)
    expect(compareVersions('x', '1.0.0')).toBeNull()
  })
})

describe('publishRelease', () => {
  it('uploads the APK first and latest.json last, with the checksum and size', async () => {
    const s = fakeStorage()
    const out = await publishRelease({ storage: s.client, apkPath: apk, commit: 'abc1234', now: () => new Date('2026-12-10T10:00:00Z') })
    expect(s.calls.filter((c) => c.method === 'POST' && c.url.includes('/object/app-releases/')).map((c) => c.url.split('/').pop())).toEqual(['LifeTrack-2.9.12.apk', 'latest.json'])
    expect(out.manifest).toEqual({ version: '2.9.12', apk: 'LifeTrack-2.9.12.apk', sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', size: 3, builtAt: '2026-12-10T10:00:00.000Z', commit: 'abc1234' })
    expect(JSON.parse(s.objects.get('latest.json') as string)).toEqual(out.manifest)
  })
  it('sends the key only as a header to the project URL, and marks latest.json uncached', async () => {
    const s = fakeStorage()
    await publishRelease({ storage: s.client, apkPath: apk })
    for (const c of s.calls) {
      expect(c.url.startsWith(URL_)).toBe(true)
      expect(c.url).not.toContain(KEY)
      expect(c.headers.Authorization).toBe(`Bearer ${KEY}`)
    }
    expect(s.calls.find((c) => c.url.endsWith('/latest.json') && c.method === 'POST')?.headers['cache-control']).toBe('max-age=0')
    expect(s.calls.find((c) => c.url.endsWith('.apk') && c.method === 'POST')?.headers['x-upsert']).toBe('true')
  })
  it('refuses to roll phones back to an older version, unless forced', async () => {
    const s = fakeStorage({ 'latest.json': manifestOf('2.9.20') })
    await expect(publishRelease({ storage: s.client, apkPath: apk })).rejects.toThrow(/already has version 2\.9\.20/)
    expect(s.calls.some((c) => c.method === 'POST')).toBe(false)
    await expect(publishRelease({ storage: s.client, apkPath: apk, force: true })).resolves.toBeTruthy()
  })
  it('replaces the same or an older version', async () => {
    for (const v of ['2.9.12', '2.9.1']) await expect(publishRelease({ storage: fakeStorage({ 'latest.json': manifestOf(v) }).client, apkPath: apk })).resolves.toBeTruthy()
  })
  it('rejects a file with the wrong name', async () => {
    const bad = path.join(dir, 'app.apk')
    writeFileSync(bad, 'x')
    await expect(publishRelease({ storage: fakeStorage().client, apkPath: bad })).rejects.toThrow(/must be named/)
  })
  it('keeps the newest three APKs and removes the rest', async () => {
    const old = Object.fromEntries(['2.9.8', '2.9.9', '2.9.10', '2.9.11'].map((v) => [`LifeTrack-${v}.apk`, 'x']))
    const s = fakeStorage({ ...old, 'latest.json': manifestOf('2.9.11') })
    const out = await publishRelease({ storage: s.client, apkPath: apk })
    expect([...out.pruned].sort()).toEqual(['LifeTrack-2.9.8.apk', 'LifeTrack-2.9.9.apk'])
    expect([...s.objects.keys()].sort()).toEqual(['LifeTrack-2.9.10.apk', 'LifeTrack-2.9.11.apk', 'LifeTrack-2.9.12.apk', 'latest.json'])
  })
  it('never prunes the APK the manifest points at, even when it is the oldest', () => {
    expect(apksToPrune(['LifeTrack-2.9.1.apk', 'LifeTrack-2.9.2.apk', 'LifeTrack-2.9.3.apk', 'LifeTrack-2.9.4.apk', 'latest.json'], 'LifeTrack-2.9.1.apk')).toEqual([])
    expect(apksToPrune(['LifeTrack-2.9.1.apk', 'LifeTrack-2.9.2.apk', 'LifeTrack-2.9.3.apk', 'LifeTrack-2.9.4.apk'], 'LifeTrack-2.9.4.apk')).toEqual(['LifeTrack-2.9.1.apk'])
  })
  it('stays successful when tidying up fails (the release is already live)', async () => {
    const s = fakeStorage()
    const failing = { ...s.client, list: async () => { throw new Error('boom') } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(publishRelease({ storage: failing, apkPath: apk })).resolves.toMatchObject({ pruned: [] })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('storage client', () => {
  it('needs both the URL and the key', () => {
    expect(() => storageClient({ url: '', key: KEY })).toThrow(/required/)
    expect(() => storageClient({ url: URL_, key: '' })).toThrow(/required/)
  })
  it('returns null for a missing manifest and for one that is not JSON', async () => {
    expect(await fakeStorage().client.getJson('latest.json')).toBeNull()
    expect(await fakeStorage({ 'latest.json': 'not json' }).client.getJson('latest.json')).toBeNull()
  })
  it('names the size limit when an upload is refused as too large, and never prints the key', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"message":"The object exceeded the maximum allowed size"}', { status: 413 }))
    const c = storageClient({ url: URL_, key: KEY, fetchImpl })
    const err = await c.put('LifeTrack-2.9.12.apk', 'x', 'application/vnd.android.package-archive', 'max-age=1').catch((e: Error) => e as Error & { status?: number })
    expect(err.message).toMatch(/50 MB/)
    expect(err.message).toMatch(/ANDROID_ABIS=arm64-v8a/)
    expect(err.message).not.toContain(KEY)
    expect(err.status).toBe(413)
  })
  it('reports other failures with the status', async () => {
    const c = storageClient({ url: URL_, key: KEY, fetchImpl: vi.fn(async () => new Response('nope', { status: 401 })) })
    await expect(c.getJson('latest.json')).rejects.toThrow(/HTTP 401/)
    await expect(c.list()).rejects.toThrow(/HTTP 401/)
    await expect(c.remove(['a'])).rejects.toThrow(/HTTP 401/)
    await expect(c.remove([])).resolves.toBeUndefined()
  })
})
