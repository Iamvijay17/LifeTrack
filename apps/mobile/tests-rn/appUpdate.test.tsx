import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { AppUpdateProvider, type UpdateNative } from '../src/features/appUpdate/AppUpdateProvider'
import { UpdateError } from '../src/features/appUpdate/core'
import { PREFS_KEY, type UpdateBackend } from '../src/features/appUpdate/service'
import AppUpdate from '../app/(app)/module/app-update'
import More from '../app/(app)/(tabs)/more'

const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {} }))
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/lib/supabase', () => ({ supabase: null, authService: null, db: null, isConfigured: false }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'ann@example.com', displayName: 'Ann' }) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/appUpdate/native', () => ({ downloadApk: jest.fn(), openInstaller: jest.fn() }))

const SHA = 'ab'.repeat(32)
const manifest = (v: string) => ({ version: v, apk: `LifeTrack-${v}.apk`, sha256: SHA, size: 36_000_000, builtAt: '2026-12-10T10:00:00Z' })
/** The private bucket, as the signed-in administrator sees it: latest.json says `v`. */
const backendFor = (v: string, over: Partial<UpdateBackend> = {}): UpdateBackend => ({
  session: jest.fn(async () => 'user-1'),
  isAdmin: jest.fn(async () => true),
  signedUrl: jest.fn(async (name: string) => `https://x.supabase.co/storage/v1/object/sign/app-releases/${name}?token=t`),
  getJson: jest.fn(async () => manifest(v)),
  ...over,
})
const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return { data, getItem: jest.fn(async (k: string) => data.get(k) ?? null), setItem: jest.fn(async (k: string, v: string) => { data.set(k, v) }) }
}
const fakeNative = (over: Partial<UpdateNative> = {}): UpdateNative => ({ download: jest.fn(async () => 'file:///cache/updates/LifeTrack-2.9.8.apk'), install: jest.fn(async () => {}), ...over })
// A check made a minute ago keeps the automatic check quiet, so each test starts from "idle" unless it wants the automatic check.
const recent = (over: object = {}) => ({ [PREFS_KEY]: JSON.stringify({ autoCheck: true, lastCheckedAt: Date.now() - 60_000, ...over }) })

const mount = async (ui: React.ReactElement, props: Partial<React.ComponentProps<typeof AppUpdateProvider>> = {}) =>
  render(<ThemeProvider><AppUpdateProvider platform="android" installedVersion="2.9.7" backend={backendFor('2.9.7')} native={fakeNative()} storage={memory(recent())} autoCheckDelayMs={0} {...props}>{ui}</AppUpdateProvider></ThemeProvider>)
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })) }

afterEach(() => { cleanup(); jest.clearAllMocks() })

describe('App updates screen', () => {
  it('shows the installed version, an unknown latest version and the last check before any check', async () => {
    await mount(<AppUpdate />)
    expect(await screen.findByLabelText('Installed version: 2.9.7')).toBeTruthy()
    expect(screen.getByLabelText('Latest version: —')).toBeTruthy()
    expect(screen.getByLabelText('Last checked: 1 min ago')).toBeTruthy()
  })

  it('says "You are up to date" after a check on the newest version', async () => {
    await mount(<AppUpdate />)
    await press('Check for updates')
    expect(await screen.findByText('You are up to date')).toBeTruthy()
    expect(screen.getByLabelText('Latest version: 2.9.7')).toBeTruthy()
    expect(screen.getByLabelText('Last checked: Just now')).toBeTruthy()
  })

  it('offers a new version, downloads it from a fresh signed URL with progress, then opens the installer', async () => {
    let finish!: (uri: string) => void
    const native = fakeNative({
      download: jest.fn((_r, _url, onProgress) => { onProgress(18_000_000, 36_000_000); return new Promise<string>((res) => { finish = res }) }),
    })
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { backend, native })
    await press('Check for updates')
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
    expect(screen.getByLabelText('Latest version: 2.9.8')).toBeTruthy()
    expect(backend.signedUrl).toHaveBeenCalledWith('latest.json', expect.any(Number))

    await press('Download and install')
    expect(await screen.findByText('Downloading 2.9.8…')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'Download progress' }).props.accessibilityValue).toMatchObject({ now: 50 })
    expect(screen.queryByRole('button', { name: 'Download and install' })).toBeNull()
    expect(backend.signedUrl).toHaveBeenCalledWith('LifeTrack-2.9.8.apk', expect.any(Number))
    expect(native.download).toHaveBeenCalledWith(expect.objectContaining({ version: '2.9.8', sha256: SHA }), expect.stringContaining('/app-releases/LifeTrack-2.9.8.apk?token='), expect.any(Function))

    finish('file:///cache/updates/LifeTrack-2.9.8.apk')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    await waitFor(() => expect(native.install).toHaveBeenCalledWith('file:///cache/updates/LifeTrack-2.9.8.apk'))
  })

  it('says "You are offline" and a retry works once the connection is back', async () => {
    let online = false
    const backend = backendFor('2.9.8', { isAdmin: jest.fn(async () => { if (!online) throw new UpdateError('offline'); return true }) })
    await mount(<AppUpdate />, { backend })
    await press('Check for updates')
    expect(await screen.findByText('You are offline')).toBeTruthy()
    expect(screen.getByText('No internet. Connect and try again.')).toBeTruthy()
    online = true
    await press('Try again')
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
  })

  it('says when nobody has published a release yet', async () => {
    await mount(<AppUpdate />, { backend: backendFor('2.9.8', { signedUrl: jest.fn(async () => { throw new UpdateError('no_release') }) }) })
    await press('Check for updates')
    expect(await screen.findByText('No release has been published yet.')).toBeTruthy()
  })

  it('asks to sign in when there is no session', async () => {
    await mount(<AppUpdate />, { backend: backendFor('2.9.8', { session: jest.fn(async () => null) }) })
    await press('Check for updates')
    expect(await screen.findByText('Sign in first')).toBeTruthy()
    expect(screen.getByText('Sign in to check for updates.')).toBeTruthy()
  })

  it('tells an account that is not an administrator that updates are not available, with nothing to press and no crash', async () => {
    const backend = backendFor('2.9.8', { isAdmin: jest.fn(async () => false) })
    await mount(<AppUpdate />, { backend })
    await press('Check for updates')
    expect(await screen.findByText('Updates are not available')).toBeTruthy()
    expect(screen.getByText('Updates are not available for this account.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Download and install' })).toBeNull()
    expect(backend.getJson).not.toHaveBeenCalled()
  })

  it('shows a failed download with a retry that downloads again (a fresh signed URL each time)', async () => {
    const download = jest.fn().mockRejectedValueOnce(new UpdateError('download')).mockResolvedValueOnce('file:///a.apk')
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { backend, native: fakeNative({ download }) })
    await press('Check for updates')
    await screen.findByText('Version 2.9.8 is available')
    await press('Download and install')
    expect(await screen.findByText('The download did not finish. Try again.')).toBeTruthy()
    await press('Try again')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    expect(download).toHaveBeenCalledTimes(2)
    expect((backend.signedUrl as jest.Mock).mock.calls.filter(([n]) => n === 'LifeTrack-2.9.8.apk')).toHaveLength(2)
  })

  it('reports a checksum mismatch, never opens the installer, and a retry downloads again', async () => {
    const download = jest.fn().mockRejectedValueOnce(new UpdateError('checksum')).mockResolvedValueOnce('file:///a.apk')
    const native = fakeNative({ download })
    await mount(<AppUpdate />, { backend: backendFor('2.9.8'), native })
    await press('Check for updates')
    await screen.findByText('Version 2.9.8 is available')
    await press('Download and install')
    expect(await screen.findByText('The file did not match')).toBeTruthy()
    expect(screen.getByText(/did not match what was published, so it was deleted/)).toBeTruthy()
    expect(native.install).not.toHaveBeenCalled()
    await press('Try again')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    expect(native.install).toHaveBeenCalledTimes(1)
  })

  it('shows offline when the signed URL for the APK cannot be fetched, and keeps the release so the retry downloads', async () => {
    let online = true
    const backend = backendFor('2.9.8', { signedUrl: jest.fn(async (name: string) => { if (!online && name.endsWith('.apk')) throw new UpdateError('offline'); return `https://x/${name}` }) })
    const native = fakeNative()
    await mount(<AppUpdate />, { backend, native })
    await press('Check for updates')
    await screen.findByText('Version 2.9.8 is available')
    online = false
    await press('Download and install')
    expect(await screen.findByText('You are offline')).toBeTruthy()
    expect(native.download).not.toHaveBeenCalled()
    online = true
    await press('Try again')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
  })

  it('lets the person open the installer again when Android did not show it', async () => {
    const install = jest.fn().mockRejectedValueOnce(new UpdateError('install')).mockResolvedValueOnce(undefined)
    await mount(<AppUpdate />, { backend: backendFor('2.9.8'), native: fakeNative({ install }) })
    await press('Check for updates')
    await screen.findByText('Version 2.9.8 is available')
    await press('Download and install')
    expect(await screen.findByText('The installer could not be opened. Try again.')).toBeTruthy()
    await press('Open installer again')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    expect(install).toHaveBeenCalledTimes(2)
  })

  it('turns the automatic check off and remembers it', async () => {
    const storage = memory(recent())
    await mount(<AppUpdate />, { storage })
    const sw = await screen.findByLabelText('Check for updates automatically')
    expect(sw.props.value).toBe(true)
    await fireEvent(sw, 'valueChange', false)
    await waitFor(() => expect(JSON.parse(storage.data.get(PREFS_KEY)!).autoCheck).toBe(false))
    expect(screen.getByLabelText('Check for updates automatically').props.value).toBe(false)
  })

  it('checks by itself on start when a day has passed, and shows the result without any press', async () => {
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { storage: memory(), backend })
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
    expect(backend.getJson).toHaveBeenCalledTimes(1)
  })

  it('waits before the automatic check, so the first screen has the network to itself', async () => {
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { storage: memory(), backend, autoCheckDelayMs: 600 })
    await screen.findByText('Version 2.9.7')
    await new Promise((r) => setTimeout(r, 200))
    expect(backend.session).not.toHaveBeenCalled()
    expect(await screen.findByText('Version 2.9.8 is available', {}, { timeout: 3000 })).toBeTruthy()
    expect(backend.getJson).toHaveBeenCalledTimes(1)
  })

  it('does not check on start when it already checked today', async () => {
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { storage: memory(recent()), backend })
    await screen.findByText('Version 2.9.7')
    expect(backend.session).not.toHaveBeenCalled()
  })

  it('does not check on start when the switch is off', async () => {
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { storage: memory({ [PREFS_KEY]: JSON.stringify({ autoCheck: false, lastCheckedAt: null }) }), backend })
    await screen.findByText('Version 2.9.7')
    expect(backend.session).not.toHaveBeenCalled()
  })

  it('stays quiet when the automatic check fails (no error for something nobody asked for)', async () => {
    const backend = backendFor('2.9.8', { isAdmin: jest.fn(async () => { throw new UpdateError('offline') }) })
    await mount(<AppUpdate />, { storage: memory(), backend })
    await waitFor(() => expect(backend.isAdmin).toHaveBeenCalled())
    await screen.findByText('Version 2.9.7')
    expect(screen.queryByText('You are offline')).toBeNull()
  })

  it('explains that updates are Android only elsewhere, and never calls the network', async () => {
    const backend = backendFor('2.9.8')
    await mount(<AppUpdate />, { platform: 'ios', storage: memory(), backend })
    expect(await screen.findByText(/only for the Android app/)).toBeTruthy()
    expect(backend.session).not.toHaveBeenCalled()
  })
})

describe('More screen', () => {
  const more = async (props: Partial<React.ComponentProps<typeof AppUpdateProvider>> = {}) => mount(<More />, props)

  it('has an App updates row with the version that opens the screen', async () => {
    await more()
    await fireEvent.press(await screen.findByText('App updates'))
    expect(mockPush).toHaveBeenCalledWith('/module/app-update')
    expect(screen.getByText(/Version 2\.9\.7/)).toBeTruthy()
    expect(screen.queryByText('Update available')).toBeNull()
  })

  it('flags a new version found by the automatic check', async () => {
    await more({ storage: memory(), backend: backendFor('2.9.8') })
    expect(await screen.findByText('Update available')).toBeTruthy()
  })

  it('steps aside for an account that cannot use updates, so it is never shown a dead end', async () => {
    await more({ storage: memory(), backend: backendFor('2.9.8', { isAdmin: jest.fn(async () => false) }) })
    await screen.findByText('Security & Privacy')
    await waitFor(() => expect(screen.queryByText('App updates')).toBeNull())
  })

  it('has no such row on iOS', async () => {
    await more({ platform: 'ios' })
    await screen.findByText('Security & Privacy')
    expect(screen.queryByText('App updates')).toBeNull()
  })
})
