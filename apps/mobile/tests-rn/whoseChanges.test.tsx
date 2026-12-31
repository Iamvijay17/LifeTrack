import { Text } from 'react-native'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'

// Who sees and sends the changes that wait for a connection, with the app's own sign-in and lock around its real store and sync. Only the server's answers
// (over an in-memory database with the real rules), the files and the sensors are replaced.
const mockAuth: { session: any; tell: (event: string, session: any) => void } = { session: null, tell: () => {} }
const mockLock: { state: any } = { state: null }
jest.mock('../src/lib/supabase', () => {
  const { createTestServer } = jest.requireActual('@lifetrack/data/testing/offlineDevice')
  const server = createTestServer('u1')
  ;(globalThis as any).__server = server
  return {
    db: server.db,
    supabase: { auth: { startAutoRefresh: () => {}, stopAutoRefresh: () => {} } },
    authService: { getSession: async () => mockAuth.session, onChange: (cb: any) => { mockAuth.tell = cb; return () => {} } },
  }
})
jest.mock('../src/lib/security', () => ({
  security: { getState: async () => mockLock.state, unlockAfterLogin: async () => mockLock.state, touch: async () => true, lock: async () => {}, verifyPin: async () => ({}), deviceKeys: {} },
}))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/features/security/deviceKey', () => ({ createDeviceKeys: () => ({ support: async () => null, localState: async () => ({ enrolled: false, broken: false, keyId: null }) }) }))

import { connection } from '../src/data/connection'
import { queryClient, store } from '../src/data/client'
import { sync } from '../src/data/syncDevice'
import { useTable } from '../src/data/useTable'
import { SecurityProvider, useSecurity } from '../src/features/security/SecurityProvider'
import { AuthProvider } from '../src/providers/AuthProvider'

const server = (globalThis as any).__server
const user = (id: string) => ({ user: { id, email: `${id}@b.c` } })
const LOCK_ON = { appLockEnabled: true, locked: false, lockScope: 'app', lockedModules: [], sessionUnlocked: true, autoLockSeconds: 300 }
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

let sec: ReturnType<typeof useSecurity>
function Tasks() {
  return <Text testID="tasks">{useTable<any>('tasks').rows.map((r) => r.title).join()}</Text>
}
/** The same rule as the Gate in app/_layout.tsx. */
function Gate() {
  sec = useSecurity()
  return sec.status === 'ready' && !sec.locked ? <Tasks /> : <Text>closed</Text>
}
const tasks = () => screen.queryByTestId('tasks')?.props.children
const titles = () => server.rows('tasks').map((r: any) => [r.user_id, r.title])
/** Another person at this phone, or nobody. */
const signIn = (id: string | null) => act(async () => {
  server.user = id ?? 'nobody'
  mockAuth.tell(id ? 'SIGNED_IN' : 'SIGNED_OUT', id && user(id))
  await new Promise((r) => setTimeout(r, 40))
})
const addOffline = async (title: string) => {
  server.online = false
  await act(async () => { await store.insert('tasks', { title }) })
  expect(tasks()).toBe(title)
}

beforeEach(async () => {
  Object.assign(server, { online: true, user: 'u1' })
  mockAuth.session = user('u1')
  mockLock.state = LOCK_ON
  await render(<QueryClientProvider client={queryClient}><AuthProvider><SecurityProvider><Gate /></SecurityProvider></AuthProvider></QueryClientProvider>)
  await waitFor(() => expect(tasks()).toBe(''))
})
afterEach(async () => {
  await cleanup()
  for (const id of ['u1', 'u2']) { await sync.wipe(id); server.user = id; await server.other.removeMany('tasks', server.rows('tasks').map((r: any) => r.id)) }
  sync.setOwner(null)
  connection.reached()
  queryClient.clear()
})

it('a locked app neither shows nor sends what waits; unlocking does both', async () => {
  await addOffline('Milk')
  await act(async () => { await sec.lockNow() })
  expect(tasks()).toBeUndefined()
  expect(sync.entries()).toEqual([])
  server.online = true
  await wait(400) // it would have been tried again by now
  expect(titles()).toEqual([])
  await act(async () => { await sec.finishUnlock() })
  await waitFor(() => expect(titles()).toEqual([['u1', 'Milk']]))
  await waitFor(() => expect(tasks()).toBe('Milk'))
})

it('the next person on the phone neither sees nor sends them; they go out when their owner signs in again', async () => {
  await addOffline('Milk')
  await signIn(null)
  expect(tasks()).toBeUndefined()
  server.online = true
  await signIn('u2')
  await wait(400)
  expect(tasks()).toBe('')
  expect(sync.entries()).toEqual([])
  expect(titles()).toEqual([])
  await signIn(null)
  await signIn('u1')
  await waitFor(() => expect(titles()).toEqual([['u1', 'Milk']]))
})
