import { useEffect } from 'react'
import { Text } from 'react-native'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'

// The app being opened without a connection: the real root, sign-in, lock, Home, store and queue. Only the server (an in-memory database with the real
// rules), the router, the files and the key store are replaced. What the server said about the lock, and to whom, is all that decides whether it opens.
const mockPhone: { signedIn: any; tell: (event: string, session: any) => void } = { signedIn: null, tell: () => {} }
const mockLock: { state: any; answers: Promise<void> | null } = { state: null, answers: null }
/** Tables whose download never gets an answer, not even a failure. */
const mockHanging = new Set<string>()
const mockDisk = new Map<string, string>()
const mockKeys = new Map<string, string>()

jest.mock('../src/lib/supabase', () => {
  const { createTestServer } = jest.requireActual('@lifetrack/data/testing/offlineDevice')
  const { connection } = require('../src/data/connection')
  const server = createTestServer('u1')
  ;(globalThis as any).__server = server
  // Every request tells whether the server can be reached, as the app's own fetch does.
  const watched = (send: any) => async (...args: any[]) => {
    try { const out = await send(...args); connection.reached(); return out }
    catch (e: any) { if (e.isNetwork) connection.lost(); else connection.reached(); throw e }
  }
  return {
    isConfigured: true,
    db: new Proxy(server.db, { get: (db: any, name: string) => (table: string, ...args: any[]) => (name === 'list' && mockHanging.has(table) ? new Promise(() => {}) : watched(db[name])(table, ...args)) }),
    storedSession: { read: async () => mockPhone.signedIn, remove: async () => { mockPhone.signedIn = null }, renewAgain: () => {} },
    supabase: { auth: { startAutoRefresh: () => {}, stopAutoRefresh: () => {} } },
    authService: {
      getSession: async () => null,
      onChange: (cb: any) => { mockPhone.tell = cb; return () => {} },
      deleteAccount: async () => { mockPhone.signedIn = null; mockPhone.tell('SIGNED_OUT', null) }, // what the library does: tests/storedSession.test.ts
    },
  }
})
jest.mock('../src/lib/security', () => {
  const answer = async () => {
    const { AppError } = require('@lifetrack/data')
    if (!(globalThis as any).__server.online) throw new AppError("Can't reach the server.", { isNetwork: true })
    await mockLock.answers
    return mockLock.state
  }
  const verifyPin = async () => {
    mockLock.state = { ...mockLock.state, locked: false, sessionUnlocked: true }
    ;(globalThis as any).__server.locked = () => false
    return { ok: true, reason: null, triesLeft: null, lockoutSeconds: 0, signedOut: false, failedAttempts: 0 }
  }
  return { security: { getState: answer, unlockAfterLogin: answer, touch: async () => true, lock: async () => {}, verifyPin, setPin: answer, deviceKeys: {} } }
})
jest.mock('../src/data/savedCopyDevice', () => {
  const { createSavedCopy } = jest.requireActual('../src/data/savedCopy')
  const cipher = { seal: async (text: string) => text, open: async (text: string) => text }
  const files = {
    read: async (n: string) => mockDisk.get(n) ?? null, write: async (n: string, b: string) => { mockDisk.set(n, b) },
    remove: async (n: string) => { mockDisk.delete(n) }, clear: async () => { mockDisk.clear() },
  }
  const vault = {
    find: async () => (mockKeys.has('copy') ? { uid: mockKeys.get('copy'), cipher } : null),
    create: async (_v: number, uid: string) => { mockKeys.set('copy', uid); return cipher }, destroy: async () => { mockKeys.delete('copy') },
  }
  return { savedCopy: createSavedCopy({ delayMs: 5, files, vault }) }
})
// A new one with each start: what it knows then is only what is in the key store.
jest.mock('../src/features/security/lastAnswerDevice', () => {
  const { createLastAnswer } = jest.requireActual('../src/features/security/lastAnswer')
  const store = { getItemAsync: async (k: string) => mockKeys.get(k) ?? null, setItemAsync: async (k: string, v: string) => { mockKeys.set(k, v) }, deleteItemAsync: async (k: string) => { mockKeys.delete(k) } }
  let current: any
  return { appStarts: () => { current = createLastAnswer(store, () => undefined) }, get lastAnswer() { return current } }
})
jest.mock('expo-router', () => {
  const { Text } = require('react-native')
  const Stack: any = ({ children }: any) => <>{children}</>
  Stack.Protected = ({ guard, children }: any) => (guard ? <>{children}</> : null)
  Stack.Screen = ({ name }: any) => { const { App } = globalThis as any; return name === '(app)' ? <App /> : name === '(auth)' ? <Text>Sign in</Text> : null }
  return { Stack, usePreventRemove: () => {}, useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }
})
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('expo-linking', () => ({ useLinkingURL: () => null, createURL: (p: string) => `lifetrack://${p}` }))
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }))
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(() => Promise.resolve()), hideAsync: jest.fn(() => Promise.resolve()) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/features/widget/WidgetSync', () => ({ WidgetSync: () => null }))
jest.mock('../src/features/smart/BannerSlot', () => ({ BannerSlot: () => null }))
jest.mock('../src/features/security/deviceKey', () => ({ createDeviceKeys: () => ({ support: async () => null, localState: async () => ({ enrolled: false, broken: false, keyId: null }) }) }))

import Root from '../app/_layout'
import Home from '../app/(app)/(tabs)/index'
import { connection } from '../src/data/connection'
import { queryClient } from '../src/data/client'
import { savedCopy } from '../src/data/savedCopyDevice'
import { useSecurity } from '../src/features/security/SecurityProvider'
import { sync } from '../src/data/syncDevice'
import { useTable } from '../src/data/useTable'
import { QuickActionsProvider } from '../src/features/quick/QuickActions'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { recentSearches } from '../src/features/search'
import { errorLog } from '../src/lib/errors'
import { AccountSection } from '../src/features/settings/parts'
import { DataGate } from '../src/ui/controls'
import { SavedCopyNotice } from '../src/ui/SavedCopyNotice'

const { todayStr } = require('@lifetrack/utils')
// A place where it is another day than in the one the app falls back on: always true for one of these two.
const ZONE = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'].find((z) => todayStr(z) !== todayStr('Asia/Kolkata'))!
const TODAY: string = todayStr(ZONE)
const server = (globalThis as any).__server
const NO_LOCK = { appLockEnabled: false, locked: false, lockScope: 'app', lockedModules: [], sessionUnlocked: true, autoLockSeconds: 300, pinLength: 4, lockoutSeconds: 0 }
const LOCK = { ...NO_LOCK, appLockEnabled: true }
const LOCKED = { ...LOCK, locked: true, sessionUnlocked: false }
const person = (id: string) => ({ user: { id, email: `${id}@b.c`, user_metadata: {} } })
const TABLES = ['tasks', 'habits', 'habit_logs', 'notes', 'user_settings']

/** The signed-in app: Home, the quick forms and the line at the bottom. `Extra` is one more page that is open. */
let opened = 0
let Extra: () => React.ReactNode = () => null
;(globalThis as any).App = function App() {
  useEffect(() => { opened++ }, [])
  return <QuickActionsProvider><Home /><Extra /><SavedCopyNotice /></QuickActionsProvider>
}
const wait = (ms = 50) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
/** The app is started; `id` signed in on this phone some time ago. */
async function start(id: string | null = 'u1', { online = true, lock = NO_LOCK }: { online?: boolean; lock?: object } = {}) {
  Object.assign(server, { online, user: id ?? 'nobody', locked: () => !!(lock as any).locked })
  mockPhone.signedIn = id && person(id)
  Object.assign(mockLock, { state: lock, answers: null })
  opened = 0
  require('../src/features/security/lastAnswerDevice').appStarts()
  await render(<Root />)
  await wait()
}
/** …and ended by the system: only what is on the disk and in the key store is left. */
async function close() {
  await wait(20) // the copy is written
  await cleanup()
  sync.setOwner(null)
  savedCopy.setOwner(null)
  queryClient.clear()
  connection.reached()
}
const home = () => screen.queryByText('Customize') !== null
const closed = () => screen.queryByText("Can't check your security settings") !== null
const lockScreen = () => screen.queryByLabelText('LifeTrack is locked') !== null
/** What this phone keeps about who used it: what is known about the lock, the copy and its key. */
const kept = () => [...mockKeys.keys(), ...mockDisk.keys()]
/** The last one with this name: a form lies over the screen it was opened from. */
const press = (name: string | RegExp) => act(async () => { await fireEvent.press(screen.getAllByRole('button', { name }).at(-1)!) })
const tick = (name: string) => act(async () => { await fireEvent.press(screen.getAllByLabelText(name)[0]!) })
const titles = () => server.rows('tasks').map((r: any) => `${r.title} ${r.status}`)
const add = async (table: string, row: object) => (await server.other.insert(table, [row]))[0]

beforeEach(async () => {
  Extra = () => null
  mockHanging.clear()
  Object.assign(server, { online: true, user: 'u1', locked: () => false })
  for (const t of TABLES) await server.other.removeMany(t, server.rows(t).map((r: any) => r.id))
  mockKeys.clear()
  mockDisk.clear()
  await add('user_settings', { timezone: ZONE })
  await add('tasks', { title: 'Water plants', due_date: TODAY, status: 'pending', priority: 'medium', category: 'Personal' })
  await add('habits', { name: 'Walk', frequency: 'daily', days_of_week: [], weekly_target: 3, start_date: '2026-10-20', color: '#22C55E' })
})
afterEach(async () => { await close(); await sync.wipe('u1'); await sync.wipe('u2') })
afterAll(() => new Promise((done) => setTimeout(done, 1500))) // animations that are still running

describe('no app lock at the server\'s last word', () => {
  it('Home opens with the last data; what is added and ticked is saved once the connection is back, and the screen stays as it is', async () => {
    await start()
    expect(home()).toBe(true)
    await close()

    await start('u1', { online: false })
    expect(home()).toBe(true)
    expect(screen.getByText(/^Can’t reach the server. Home shows data saved /)).toBeTruthy()
    await tick('Complete Water plants')
    await press('Complete habit')
    await press('Walk, not done')
    await press('Close')
    await press('Add task')
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Buy milk')
    await press('Add task')
    await waitFor(() => expect(screen.getAllByText('Buy milk').length).toBeGreaterThan(0))
    expect(screen.getAllByLabelText('Mark not done Water plants').length).toBeGreaterThan(0)
    expect(screen.getAllByLabelText('Mark not done Walk').length).toBeGreaterThan(0)
    expect(screen.getByText(/^Can’t reach the server. 3 changes are waiting to be saved/)).toBeTruthy()
    expect(titles()).toEqual(['Water plants pending'])

    let answer = () => {}
    mockLock.answers = new Promise((r) => { answer = r })
    server.online = true
    server.log.length = 0
    await press(/3 changes are waiting/)
    await press('Try now')
    await wait(300)
    expect(server.writes()).toEqual([]) // what the server says about the lock comes first
    await act(async () => answer())
    await waitFor(() => expect(sync.getStatus()).toMatchObject({ total: 0, offline: false }))
    expect(titles()).toEqual(['Water plants done', 'Buy milk pending'])
    expect(server.rows('tasks')[1].due_date).toBe(TODAY)
    expect(server.rows('habit_logs')).toMatchObject([{ log_date: TODAY, status: 'done' }])
    await waitFor(() => expect(screen.queryByText(/Can’t reach the server/)).toBeNull())
    expect(screen.getAllByText('Buy milk').length).toBeGreaterThan(0)
    expect(opened).toBe(1)
  }, 20_000)
  it('a lock that was switched on meanwhile closes it with the first answer, and nothing has been sent; the PIN lets the changes go', async () => {
    await start()
    await close()
    await start('u1', { online: false })
    await tick('Complete Water plants')
    expect(screen.getByText(/1 change is waiting to be saved/)).toBeTruthy()

    mockLock.state = LOCKED
    Object.assign(server, { online: true, locked: () => true })
    server.log.length = 0
    await act(async () => { sync.tryNow() })
    await waitFor(() => expect(lockScreen()).toBe(true))
    expect(home()).toBe(false)
    expect(screen.queryByText(/waiting to be saved/)).toBeNull()
    await wait(1500) // it would have been tried by now
    expect(server.writes()).toEqual([])
    expect([...mockKeys.values()]).toEqual(['u1']) // the key of the copy; what was known about the lock is gone
    for (const digit of '1234') await press(digit)
    await waitFor(() => expect(home()).toBe(true), { timeout: 3000 })
    await waitFor(() => expect(titles()).toEqual(['Water plants done']))
    await close()

    await start('u1', { online: false, lock: LOCK })
    expect([home(), closed()]).toEqual([false, true])
  }, 20_000)
  it('the server is asked again by itself, and what could not be loaded is loaded', async () => {
    await start()
    await add('notes', { title: 'A note' })
    await close()
    Extra = function Notes() {
      const { rows, loading, error, refetch } = useTable<any>('notes')
      return <DataGate loading={loading} error={error} onRetry={refetch}>{rows.map((r) => <Text key={r.id}>{r.title}</Text>)}</DataGate>
    }
    mockHanging.add('notes')
    await start('u1', { online: false })
    expect(home()).toBe(true)
    // Any other page needs a connection first, and says so before the library gives up.
    await waitFor(() => expect(screen.getByText('Could not load')).toBeTruthy(), { timeout: 4000 })
    expect(screen.getByText("Can't reach the server. Check your internet connection.")).toBeTruthy()
    mockHanging.clear()
    server.online = true
    await waitFor(() => expect(screen.getByText('A note')).toBeTruthy(), { timeout: 7000 })
    expect(screen.queryByText(/an.t reach the server/)).toBeNull()
  }, 20_000)
})

describe('stays closed without a connection', () => {
  const offline = async (id = 'u1') => {
    await start(id, { online: false })
    expect([home(), lockScreen(), closed()]).toEqual([false, false, true])
    expect(screen.getByText("Can't reach the server. Check your internet connection. LifeTrack stays closed until it can.")).toBeTruthy()
  }
  it('when the server has never said anything about the lock on this phone; it opens with the first answer', async () => {
    await offline()
    server.online = true
    await press('Try again')
    await waitFor(() => expect(home()).toBe(true))
  }, 20_000)
  it('when there was a lock at the last word', async () => {
    await start('u1', { lock: LOCK })
    expect(home()).toBe(true)
    await close()
    await offline()
  }, 20_000)
  it('when a lock was being switched on from this phone, and the answer got lost', async () => {
    let sec: ReturnType<typeof useSecurity>
    Extra = function Grab() { sec = useSecurity(); return null }
    await start()
    server.online = false
    await act(async () => { await expect(sec.api!.setPin('2486')).rejects.toThrow() })
    expect(home()).toBe(true)
    await close()
    await offline()
  }, 20_000)
  it('when the last word was about somebody else, who used this phone before', async () => {
    await start('u2')
    expect(home()).toBe(true)
    await close()
    await offline('u1')
    await close()
    await start('u2', { online: false }) // and that one is not known any more by then? It is: nobody else has been answered since.
    expect(home()).toBe(true)
  }, 20_000)
  it('when this person signed out on this phone in between', async () => {
    await start()
    expect(home()).toBe(true)
    expect(kept().length).toBeGreaterThan(1)
    expect(await recentSearches.remember('u1', 'salary')).toEqual(['salary'])
    const unsent = () => AsyncStorage.getItem('lifetrack:errors')
    await errorLog.report(new Error('nobody expected this'))!.written
    expect(await unsent()).toContain('nobody expected this')
    await act(async () => { mockPhone.tell('SIGNED_OUT', null) })
    expect(screen.getByText('Sign in')).toBeTruthy()
    await wait()
    expect(kept()).toEqual([])
    expect(await recentSearches.read('u1')).toEqual([])
    expect(await unsent()).toBeNull()
    server.online = false
    await act(async () => { mockPhone.tell('SIGNED_IN', person('u1')) }) // and the connection goes right after signing in again
    await wait()
    expect([home(), closed()]).toEqual([false, true])
    await close()
    await offline()
  }, 20_000)
  it('when the account was deleted on this phone', async () => {
    Extra = AccountSection
    await start()
    expect(home()).toBe(true)
    expect(kept().length).toBeGreaterThan(1)
    await press('Delete account…')
    await fireEvent.changeText(screen.getByLabelText(/^Type .* to confirm$/), 'DELETE')
    await press('Delete everything')
    await waitFor(() => expect(screen.getByText('Sign in')).toBeTruthy())
    await wait()
    expect(kept()).toEqual([])
    await close()
    await offline()
  }, 20_000)
})

it('nobody sees the data of the person who used this phone before, with or without a connection', async () => {
  const theirs = () => screen.queryAllByText('Water plants').length > 0
  await start('u1')
  expect([home(), theirs()]).toEqual([true, true])
  await close()
  await start('u2', { online: false })
  expect([home(), closed(), theirs()]).toEqual([false, true, false])
  await close()
  TABLES.forEach((t) => mockHanging.add(t))
  await start('u2') // their own rows are still on their way, and nothing else takes their place
  expect(theirs()).toBe(false)
  await close()
  mockHanging.clear()
  await start('u2')
  expect([home(), theirs()]).toEqual([true, false])
  await close()
  await start('u2', { online: false }) // the server has said "no app lock" about this one as well
  expect([home(), theirs()]).toEqual([true, false])
  await close()
  await start('u1', { online: false }) // and the first one's data has gone from the phone with the other sign-in
  expect([home(), closed(), theirs()]).toEqual([false, true, false])
}, 20_000)
