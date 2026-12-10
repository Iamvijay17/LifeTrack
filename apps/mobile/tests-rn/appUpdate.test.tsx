import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { AppUpdateProvider, type UpdateNative } from '../src/features/appUpdate/AppUpdateProvider'
import { UpdateError } from '../src/features/appUpdate/core'
import { PREFS_KEY, type FetchLike } from '../src/features/appUpdate/service'
import AppUpdate from '../app/(app)/module/app-update'
import More from '../app/(app)/(tabs)/more'

const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [] }))
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'ann@example.com', displayName: 'Ann' }) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/appUpdate/native', () => ({ downloadApk: jest.fn(), openInstaller: jest.fn() }))

const REPO = 'Iamvijay17/LifeTrack'
const feed = (v: string) => ({ tag_name: `v${v}`, body: '## Fixes\n* Better sleep chart', published_at: '2026-12-01T10:00:00Z', html_url: `https://github.com/${REPO}/releases/tag/v${v}`, assets: [{ name: `LifeTrack-${v}.apk`, size: 62_000_000, browser_download_url: `https://github.com/${REPO}/releases/download/v${v}/LifeTrack-${v}.apk` }] })
const answer = (v: string): FetchLike => jest.fn(async () => ({ ok: true, status: 200, json: async () => feed(v) }))
const memory = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial))
  return { data, getItem: jest.fn(async (k: string) => data.get(k) ?? null), setItem: jest.fn(async (k: string, v: string) => { data.set(k, v) }) }
}
const fakeNative = (over: Partial<UpdateNative> = {}): UpdateNative => ({ download: jest.fn(async () => 'file:///cache/updates/LifeTrack-2.9.8.apk'), install: jest.fn(async () => {}), ...over })
// A check made a minute ago keeps the automatic check quiet, so each test starts from "idle" unless it wants the automatic check.
const recent = (over: object = {}) => ({ [PREFS_KEY]: JSON.stringify({ autoCheck: true, lastCheckedAt: Date.now() - 60_000, ...over }) })

const mount = async (ui: React.ReactElement, props: Partial<React.ComponentProps<typeof AppUpdateProvider>> = {}) =>
  render(<ThemeProvider><AppUpdateProvider platform="android" installedVersion="2.9.7" repo={REPO} native={fakeNative()} storage={memory(recent())} {...props}>{ui}</AppUpdateProvider></ThemeProvider>)
const press = async (name: string) => { await fireEvent.press(screen.getByRole('button', { name })) }

afterEach(() => { cleanup(); jest.clearAllMocks() })

describe('App updates screen', () => {
  it('shows the installed version, an unknown latest version and "Never" before any check', async () => {
    await mount(<AppUpdate />, { fetchImpl: answer('2.9.7') })
    expect(await screen.findByLabelText('Installed version: 2.9.7')).toBeTruthy()
    expect(screen.getByLabelText('Latest version: —')).toBeTruthy()
  })

  it('says "You are up to date" after a check on the newest version', async () => {
    await mount(<AppUpdate />, { fetchImpl: answer('2.9.7') })
    expect(screen.getByLabelText('Last checked: 1 min ago')).toBeTruthy()
    await press('Check for updates')
    expect(await screen.findByText('You are up to date')).toBeTruthy()
    expect(screen.getByLabelText('Latest version: 2.9.7')).toBeTruthy()
    expect(screen.getByLabelText('Last checked: Just now')).toBeTruthy()
  })

  it('offers a new version with its notes, downloads it with progress, then opens the installer', async () => {
    let finish!: (uri: string) => void
    const native = fakeNative({
      download: jest.fn((_r, onProgress) => { onProgress(31_000_000, 62_000_000); return new Promise<string>((res) => { finish = res }) }),
    })
    await mount(<AppUpdate />, { fetchImpl: answer('2.9.8'), native })
    await press('Check for updates')
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
    expect(screen.getByText(/Better sleep chart/)).toBeTruthy()
    expect(screen.getByLabelText('Latest version: 2.9.8')).toBeTruthy()

    await press('Download and install')
    expect(await screen.findByText('Downloading 2.9.8…')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'Download progress' }).props.accessibilityValue).toMatchObject({ now: 50 })
    expect(screen.queryByRole('button', { name: 'Download and install' })).toBeNull()

    finish('file:///cache/updates/LifeTrack-2.9.8.apk')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    await waitFor(() => expect(native.install).toHaveBeenCalledWith('file:///cache/updates/LifeTrack-2.9.8.apk'))
  })

  it('says "You are offline" and a retry works once the connection is back', async () => {
    let online = false
    const fetchImpl: FetchLike = jest.fn(async () => { if (!online) throw new TypeError('Network request failed'); return { ok: true, status: 200, json: async () => feed('2.9.8') } })
    await mount(<AppUpdate />, { fetchImpl })
    await press('Check for updates')
    expect(await screen.findByText('You are offline')).toBeTruthy()
    expect(screen.getByText('No internet. Connect and try again.')).toBeTruthy()
    online = true
    await press('Try again')
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
  })

  it('shows a failed download with a retry that downloads again', async () => {
    const download = jest.fn().mockRejectedValueOnce(new UpdateError('download')).mockResolvedValueOnce('file:///a.apk')
    const native = fakeNative({ download })
    await mount(<AppUpdate />, { fetchImpl: answer('2.9.8'), native })
    await press('Check for updates')
    await screen.findByText('Version 2.9.8 is available')
    await press('Download and install')
    expect(await screen.findByText('The download did not finish. Try again.')).toBeTruthy()
    await press('Try again')
    expect(await screen.findByText('Ready to install')).toBeTruthy()
    expect(download).toHaveBeenCalledTimes(2)
  })

  it('lets the person open the installer again when Android did not show it', async () => {
    const install = jest.fn().mockRejectedValueOnce(new UpdateError('install')).mockResolvedValueOnce(undefined)
    await mount(<AppUpdate />, { fetchImpl: answer('2.9.8'), native: fakeNative({ install }) })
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
    await mount(<AppUpdate />, { storage, fetchImpl: answer('2.9.7') })
    const sw = await screen.findByLabelText('Check for updates automatically')
    expect(sw.props.value).toBe(true)
    await fireEvent(sw, 'valueChange', false)
    await waitFor(() => expect(JSON.parse(storage.data.get(PREFS_KEY)!).autoCheck).toBe(false))
    expect(screen.getByLabelText('Check for updates automatically').props.value).toBe(false)
  })

  it('checks by itself on start when a day has passed, and shows the result without any press', async () => {
    const fetchImpl = answer('2.9.8')
    await mount(<AppUpdate />, { storage: memory(), fetchImpl })
    expect(await screen.findByText('Version 2.9.8 is available')).toBeTruthy()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('does not check on start when it already checked today', async () => {
    const fetchImpl = answer('2.9.8')
    await mount(<AppUpdate />, { storage: memory(recent()), fetchImpl })
    await screen.findByText('Version 2.9.7')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not check on start when the switch is off', async () => {
    const fetchImpl = answer('2.9.8')
    await mount(<AppUpdate />, { storage: memory({ [PREFS_KEY]: JSON.stringify({ autoCheck: false, lastCheckedAt: null }) }), fetchImpl })
    await screen.findByText('Version 2.9.7')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('stays quiet when the automatic check fails (no error for something nobody asked for)', async () => {
    const fetchImpl: FetchLike = jest.fn(async () => { throw new TypeError('Network request failed') })
    await mount(<AppUpdate />, { storage: memory(), fetchImpl })
    await waitFor(() => expect(fetchImpl).toHaveBeenCalled())
    await screen.findByText('Version 2.9.7')
    expect(screen.queryByText('You are offline')).toBeNull()
  })

  it('explains that updates are Android only elsewhere, and never calls the network', async () => {
    const fetchImpl = answer('2.9.8')
    await mount(<AppUpdate />, { platform: 'ios', storage: memory(), fetchImpl })
    expect(await screen.findByText(/only for the Android app/)).toBeTruthy()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('More screen', () => {
  const more = async (props: Partial<React.ComponentProps<typeof AppUpdateProvider>> = {}) => mount(<More />, props)

  it('has an App updates row with the version that opens the screen', async () => {
    await more({ fetchImpl: answer('2.9.7') })
    await fireEvent.press(await screen.findByText('App updates'))
    expect(mockPush).toHaveBeenCalledWith('/module/app-update')
    expect(screen.getByText(/Version 2\.9\.7/)).toBeTruthy()
    expect(screen.queryByText('Update available')).toBeNull()
  })

  it('flags a new version found by the automatic check', async () => {
    await more({ storage: memory(), fetchImpl: answer('2.9.8') })
    expect(await screen.findByText('Update available')).toBeTruthy()
  })

  it('has no such row on iOS', async () => {
    await more({ platform: 'ios', fetchImpl: answer('2.9.8') })
    await screen.findByText('Security & Privacy')
    expect(screen.queryByText('App updates')).toBeNull()
  })
})
