// Publishes the Android APK to the PRIVATE Supabase Storage bucket `app-releases` (migration 0035) for the in-app "Check for update".
// Used by CI (.github/workflows/android-release.yml) and by `scripts/release-android.sh --upload`. Nothing here ever goes to a public place.
//
//   node scripts/app-release.mjs needs-build [--force]     prints build=true|false (appends to $GITHUB_OUTPUT when set): did the app change since the last upload?
//   node scripts/app-release.mjs publish --apk <file> [--commit <sha>] [--force]
//                                                            uploads the APK, then latest.json, then prunes old APKs
//
// Environment: SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY. The key is only ever sent to that URL as a header; it is never printed.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFileSync, createReadStream, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUCKET = 'app-releases'
export const MANIFEST = 'latest.json'
export const APK_NAME = /^LifeTrack-(\d+\.\d+\.\d+)\.apk$/
/** Old APKs kept next to the newest one (a phone that is mid-download of the previous one must still finish). */
export const KEEP_APKS = 3

// ---- versions ----

const parseVersion = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? ''))
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}
/** -1, 0, 1, or null when either side is not x.y.z. */
export function compareVersions(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return null
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

// ---- did the app change? ----

const RELEVANT = [/^apps\/mobile\//, /^packages\//, /^pnpm-lock\.yaml$/]
// Things in those folders that cannot change what ships in the APK.
const IRRELEVANT = [/^apps\/mobile\/(tests|tests-rn|e2e)\//, /^packages\/[^/]+\/tests?\//, /\.md$/i, /^apps\/mobile\/\.maestro\//]
export const isBuildRelevant = (file) => RELEVANT.some((r) => r.test(file)) && !IRRELEVANT.some((r) => r.test(file))

/** The `Version bump` workflow rewrites only the version number in these files on every merge; that alone must not trigger a build. */
export function withoutVersion(file, text) {
  if (file === 'apps/mobile/app.config.ts') return text.replace(/^(\s*version: ')[^']*'/m, "$1'")
  if (file.endsWith('package.json')) return text.replace(/^( {2}"version": ")[^"]*"/m, '$1"')
  return text
}

/** `changes`: [{ file, before, after }] for the files that differ between the last uploaded commit and now (before is null for a new file). */
export function needsBuild(changes) {
  return changes.some(({ file, before, after }) => isBuildRelevant(file) && (before === null || after === null || withoutVersion(file, before) !== withoutVersion(file, after)))
}

// ---- the manifest ----

export function buildManifest({ version, apk, sha256, size, builtAt, commit }) {
  if (!parseVersion(version)) throw new Error(`Not a version: ${version}`)
  if (!APK_NAME.test(apk)) throw new Error(`Not an APK name: ${apk}`)
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 must be 64 lowercase hex characters')
  if (!Number.isInteger(size) || size <= 0) throw new Error('size must be a positive number of bytes')
  return { version, apk, sha256, size, builtAt, ...(commit ? { commit } : {}) }
}

export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// ---- Storage (REST, service role) ----

export class StorageError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

export function storageClient({ url, key, fetchImpl = fetch }) {
  if (!url || !key) throw new Error('SUPABASE_URL (or EXPO_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are required.')
  const base = `${url.replace(/\/+$/, '')}/storage/v1`
  const auth = { Authorization: `Bearer ${key}`, apikey: key }
  const fail = async (what, res) => {
    const body = (await res.text().catch(() => '')).slice(0, 300)
    const hint = res.status === 413 ? ' The file is over the Storage size limit: the Supabase Free plan allows 50 MB per file (build with ANDROID_ABIS=arm64-v8a, or raise the limit in Project Settings → Storage).' : ''
    throw new StorageError(`${what} failed: HTTP ${res.status} ${body}${hint}`, res.status)
  }
  const objectUrl = (name) => `${base}/object/${BUCKET}/${name.split('/').map(encodeURIComponent).join('/')}`
  return {
    /** The object's JSON, or null when there is none yet. */
    async getJson(name) {
      const res = await fetchImpl(objectUrl(name), { headers: auth })
      if (res.status === 404 || res.status === 400) return null
      if (!res.ok) await fail(`Reading ${name}`, res)
      try { return await res.json() } catch { return null }
    },
    async put(name, body, contentType, cacheControl) {
      const res = await fetchImpl(objectUrl(name), { method: 'POST', headers: { ...auth, 'content-type': contentType, 'x-upsert': 'true', 'cache-control': cacheControl }, body })
      if (!res.ok) await fail(`Uploading ${name}`, res)
    },
    async list() {
      const res = await fetchImpl(`${base}/object/list/${BUCKET}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 1000, offset: 0 }) })
      if (!res.ok) await fail('Listing the bucket', res)
      return (await res.json()).map((o) => o.name)
    },
    async remove(names) {
      if (!names.length) return
      const res = await fetchImpl(`${base}/object/${BUCKET}`, { method: 'DELETE', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: names }) })
      if (!res.ok) await fail('Removing old APKs', res)
    },
  }
}

/** Which APKs to delete: everything but the `keep` newest versions, and never the one the manifest points at. */
export function apksToPrune(names, currentApk, keep = KEEP_APKS) {
  const apks = names.filter((n) => APK_NAME.test(n)).sort((a, b) => compareVersions(APK_NAME.exec(b)[1], APK_NAME.exec(a)[1]))
  return apks.slice(keep).filter((n) => n !== currentApk)
}

/**
 * Uploads the APK first and latest.json last, so the manifest never points at a file that is not there yet.
 * Refuses to replace a newer published version (an older local build must not roll phones back) unless `force`.
 */
export async function publishRelease({ storage, apkPath, apkBytes, commit, now = () => new Date(), force = false, keep = KEEP_APKS, hash = sha256File, stat = statSync, read = readFileSync }) {
  const apk = path.basename(apkPath)
  const match = APK_NAME.exec(apk)
  if (!match) throw new Error(`The APK must be named LifeTrack-<x.y.z>.apk, got ${apk}`)
  const version = match[1]
  const current = await storage.getJson(MANIFEST)
  if (!force && current && compareVersions(current.version, version) === 1) {
    throw new Error(`The bucket already has version ${current.version}, newer than ${version}. Nothing uploaded (use --force to replace it).`)
  }
  const manifest = buildManifest({ version, apk, sha256: await hash(apkPath), size: stat(apkPath).size, builtAt: now().toISOString(), commit })
  await storage.put(apk, apkBytes ?? read(apkPath), 'application/vnd.android.package-archive', 'max-age=3600')
  await storage.put(MANIFEST, JSON.stringify(manifest, null, 2), 'application/json', 'max-age=0')
  let pruned = []
  try {
    pruned = apksToPrune(await storage.list(), apk, keep)
    await storage.remove(pruned)
  } catch (e) {
    // The release is already live; failing to tidy up must not fail it.
    pruned = []
    console.warn(`Could not remove old APKs: ${e.message}`)
  }
  return { manifest, pruned }
}

// ---- command line ----

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

function changesSince(base) {
  const files = git('diff', '--name-only', base, 'HEAD', '--', 'apps/mobile', 'packages', 'pnpm-lock.yaml').split('\n').filter(Boolean)
  const show = (ref, file) => { try { return git('show', `${ref}:${file}`) } catch { return null } }
  return files.map((file) => ({ file, before: show(base, file), after: show('HEAD', file) }))
}

const flag = (args, name) => args.includes(name)
const option = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }

async function main(argv) {
  const [command, ...args] = argv
  const url = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (command === 'needs-build') {
    let build = true
    let why = 'forced'
    if (!flag(args, '--force')) {
      const current = await storageClient({ url, key }).getJson(MANIFEST)
      if (!current?.commit) why = 'nothing has been uploaded yet'
      else {
        try {
          build = needsBuild(changesSince(current.commit))
          why = build ? `the app changed since ${current.commit.slice(0, 7)}` : `no app change since ${current.commit.slice(0, 7)}`
        } catch {
          why = `the last built commit ${String(current.commit).slice(0, 7)} is not in this history`
        }
      }
    }
    console.log(`build=${build} (${why})`)
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `build=${build}\n`)
    return
  }
  if (command === 'publish') {
    const apkPath = option(args, '--apk')
    if (!apkPath) throw new Error('publish needs --apk <file>')
    const commit = option(args, '--commit') || (() => { try { return git('rev-parse', 'HEAD').trim() } catch { return undefined } })()
    const { manifest, pruned } = await publishRelease({ storage: storageClient({ url, key }), apkPath, commit, force: flag(args, '--force') })
    console.log(`Uploaded ${manifest.apk} (${(manifest.size / 1048576).toFixed(1)} MB, sha256 ${manifest.sha256.slice(0, 12)}…) and ${MANIFEST} to the private bucket "${BUCKET}".`)
    if (pruned.length) console.log(`Removed old APKs: ${pruned.join(', ')}`)
    return
  }
  throw new Error('Usage: app-release.mjs needs-build [--force] | publish --apk <file> [--commit <sha>] [--force]')
}

// Real paths on both sides, as in bump-version.mjs.
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`::error::${e.message}`)
    process.exit(1)
  })
}
