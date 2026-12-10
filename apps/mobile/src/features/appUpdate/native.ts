// Device-only glue: download the APK, check it, and hand it to Android's installer. Needs a real phone to run, so it is kept thin and
// is excluded from the unit-test coverage gate (see vitest.config.ts); the decisions it makes live in core.ts (verifyDownload).
import { File } from 'expo-file-system'
import * as FileSystem from 'expo-file-system/legacy'
import * as IntentLauncher from 'expo-intent-launcher'
import { UpdateError, verifyDownload, type ReleaseInfo } from './core'

const DIR = () => `${FileSystem.cacheDirectory}updates/`

/** Removes APKs from earlier downloads so the cache does not keep 40 MB per version. */
export async function cleanOldApks(): Promise<void> {
  try { await FileSystem.deleteAsync(DIR(), { idempotent: true }) } catch { /* nothing to clean */ }
}

/**
 * Downloads from a signed URL into the app's private cache, then checks the size and the SHA-256 from latest.json.
 * A file that fails either check is deleted and never offered to the installer.
 */
export async function downloadApk(release: ReleaseInfo, signedUrl: string, onProgress: (received: number, total: number | null) => void): Promise<string> {
  await cleanOldApks()
  await FileSystem.makeDirectoryAsync(DIR(), { intermediates: true })
  const target = `${DIR()}${release.apkName}`
  const task = FileSystem.createDownloadResumable(signedUrl, target, {}, (p) => {
    onProgress(p.totalBytesWritten, p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : release.apkSize)
  })
  let result: Awaited<ReturnType<typeof task.downloadAsync>>
  try { result = await task.downloadAsync() } catch { await cleanOldApks(); throw new UpdateError('download') }
  if (!result || result.status !== 200) { await cleanOldApks(); throw new UpdateError('download') }

  let bytes: number | null = null
  let digest: string | null = null
  try {
    const info = await FileSystem.getInfoAsync(result.uri)
    bytes = info.exists ? info.size ?? null : null
    // Only hash a file of the promised size; a cut-off file is already known to be bad.
    if (bytes === release.apkSize) digest = await new File(result.uri).digest('SHA-256')
  } catch { /* a file that cannot be read counts as a failed download */ }
  const verdict = verifyDownload({ bytes, expectedSize: release.apkSize, sha256: digest, expectedSha256: release.sha256 })
  if (verdict !== 'ok') {
    await cleanOldApks()
    throw new UpdateError(verdict)
  }
  return result.uri
}

/** Opens Android's package installer for the file. The person still has to confirm; Android never lets an app install silently. */
export async function openInstaller(fileUri: string): Promise<void> {
  try {
    const contentUri = await FileSystem.getContentUriAsync(fileUri)
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      type: 'application/vnd.android.package-archive',
      flags: 1 /* FLAG_GRANT_READ_URI_PERMISSION */,
    })
  } catch {
    throw new UpdateError('install')
  }
}
