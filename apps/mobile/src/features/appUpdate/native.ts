// Device-only glue: download the APK and hand it to Android's installer. Needs a real phone to run, so it is kept thin and
// is excluded from the unit-test coverage gate (see vitest.config.ts); the decisions it makes live in core.ts.
import * as FileSystem from 'expo-file-system/legacy'
import * as IntentLauncher from 'expo-intent-launcher'
import { UpdateError, isCompleteDownload, type ReleaseInfo } from './core'

const DIR = () => `${FileSystem.cacheDirectory}updates/`

/** Removes APKs from earlier downloads so the cache does not keep 60 MB per version. */
export async function cleanOldApks(): Promise<void> {
  try { await FileSystem.deleteAsync(DIR(), { idempotent: true }) } catch { /* nothing to clean */ }
}

export async function downloadApk(release: ReleaseInfo, onProgress: (received: number, total: number | null) => void): Promise<string> {
  await cleanOldApks()
  await FileSystem.makeDirectoryAsync(DIR(), { intermediates: true })
  const target = `${DIR()}${release.apkName.replace(/[^A-Za-z0-9._-]/g, '_')}`
  const task = FileSystem.createDownloadResumable(release.apkUrl, target, {}, (p) => {
    onProgress(p.totalBytesWritten, p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : null)
  })
  let result: Awaited<ReturnType<typeof task.downloadAsync>>
  try { result = await task.downloadAsync() } catch { throw new UpdateError('download') }
  if (!result || result.status !== 200) throw new UpdateError('download')
  const info = await FileSystem.getInfoAsync(result.uri)
  if (!info.exists || !isCompleteDownload(info.size ?? null, release.apkSize)) throw new UpdateError('download')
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
