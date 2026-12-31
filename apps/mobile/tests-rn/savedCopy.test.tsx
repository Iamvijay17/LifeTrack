import { useContext, useState } from 'react'
import { Text } from 'react-native'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'

// Opening the app on a phone that has a saved copy: the real cache, store, hooks and providers, with the server, the files and the key store replaced.
const mockServer: { rows: Record<string, any[]>; error: unknown; hold: Promise<void> | null } = { rows: {}, error: null, hold: null }
const mockWrites: any[] = []
const mockLockState: { value: any } = { value: null }
const mockAuth: { session: any; cb: ((e: string, s: any) => void) | null } = { session: null, cb: null }
const mockDisk = new Map<string, string>()
const mockKey: { uid: string | null } = { uid: null }

jest.mock('../src/data/savedCopyDevice', () => {
  const { createSavedCopy } = jest.requireActual('../src/data/savedCopy')
  const cipher = { // stands in for AES (tests/savedCopy.test.ts uses the real thing)
    seal: async (text: string, to: string) => `${to}|${text}`,
    open: async (b: string, to: string) => { if (!b.startsWith(`${to}|`)) throw new Error('bad'); return b.slice(to.length + 1) },
  }
  return {
    savedCopy: createSavedCopy({
      delayMs: 5,
      files: {
        read: async (n: string) => mockDisk.get(n) ?? null, write: async (n: string, b: string) => { mockDisk.set(n, b) },
        remove: async (n: string) => { mockDisk.delete(n) }, clear: async () => { mockDisk.clear() },
      },
      vault: {
        find: async () => (mockKey.uid ? { uid: mockKey.uid, cipher } : null),
        create: async (_v: number, uid: string) => { mockKey.uid = uid; return cipher }, destroy: async () => { mockKey.uid = null },
      },
    }),
  }
})
jest.mock('../src/lib/supabase', () => ({
  db: {
    list: async (t: string) => { await mockServer.hold; if (mockServer.error) throw mockServer.error; return mockServer.rows[t] ?? [] },
    rpc: async () => null, remove: async (t: string, id: string) => { mockWrites.push(['remove', t, id]) }, removeMany: async () => {},
    insert: async (t: string, rows: any[]) => { mockWrites.push(['insert', t]); return rows.map((r, i) => ({ id: `n${i}`, ...r })) },
    update: async (t: string, id: string, patch: any) => { mockWrites.push(['update', t]); return { id, ...patch } },
    upsert: async (t: string, rows: any[]) => { mockWrites.push(['upsert', t, rows[0]]); return rows.map((r) => ({ id: 's', ...r })) },
  },
  supabase: { auth: { startAutoRefresh: () => {}, stopAutoRefresh: () => {} } },
  authService: {
    getSession: async () => { if (mockAuth.session instanceof Error) throw mockAuth.session; return mockAuth.session },
    onChange: (cb: any) => { mockAuth.cb = cb; return () => {} },
  },
}))
jest.mock('../src/lib/security', () => ({
  security: { getState: async () => mockLockState.value, unlockAfterLogin: async () => mockLockState.value, touch: async () => true, lock: async () => {}, verifyPin: async () => ({}), deviceKeys: {} },
}))
// The real provider renders nothing until the native side reports the insets.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/features/security/deviceKey', () => ({ createDeviceKeys: () => ({ support: async () => null, localState: async () => ({ enrolled: false, broken: false, keyId: null }) }) }))

import { api, queryClient, store } from '../src/data/client'
import { FreshOnly } from '../src/data/freshOnly'
import { savedCopy } from '../src/data/savedCopyDevice'
import { useTable } from '../src/data/useTable'
import { SavedCopyNotice } from '../src/ui/SavedCopyNotice'
import { RecurringRunner } from '../src/features/finance/RecurringRunner'
import { useSecurity, SecurityProvider } from '../src/features/security/SecurityProvider'
import { useHealthAccount } from '../src/features/healthconnect/useHealthAccount'
import { useSettings } from '../src/hooks/useSettings'
import { useTables } from '../src/hooks/useTables'
import { TaskForm } from '../src/features/planner/TaskForm'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { AuthProvider } from '../src/providers/AuthProvider'
import type { TableName } from '../src/data/rows'

const UNLOCKED = { appLockEnabled: false, locked: false, lockScope: 'app', lockedModules: [], sessionUnlocked: true, autoLockSeconds: 300 }
const user = (id: string) => ({ user: { id, email: 'a@b.c' } })
const OLD = [{ id: 't1', title: 'Old title', updated_at: '1' }]
const NEW = [{ id: 't1', title: 'New title', updated_at: '2' }]
const SETTINGS = [{ id: 's', timezone: 'Asia/Kolkata', habit_prefs: { a: 1 }, updated_at: '1' }]
const RULE = { id: 'r', name: 'Rent', type: 'expense', amount_paise: 100, category: 'Rent', frequency: 'monthly', interval_count: 1, start_date: '2020-01-01', next_date: '2020-01-01', end_date: '2020-01-01', active: true, updated_at: '1' }

const save = (uid: string, table: string, rows: unknown[]) => { mockKey.uid = uid; mockDisk.set(`${table}.copy`, `1:${uid}:${table}|${JSON.stringify({ savedAt: 5, rows })}`) }
let release: () => void = () => {}
const holdServer = () => { mockServer.hold = new Promise((r) => { release = () => { mockServer.hold = null; r() } }) }
const settle = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })

function Tasks({ table = 'tasks', name = 'tasks' }: { table?: TableName; name?: string }) {
  const one = useTable(table)
  const many = useTables(table)
  const say = (rows: object[], q: { loading: boolean; error: Error | null; unconfirmed: boolean }) =>
    q.loading ? 'loading' : q.error ? `error ${q.error.message}` : `${rows.map((r) => (r as { title?: string }).title).join()}${q.unconfirmed ? ' (saved)' : ''}`
  return <><Text testID={name}>{say(one.rows, one)}</Text><Text testID={`${name}-many`}>{say(many.data[table]!, many)}</Text></>
}
/** The same rule as the Gate in app/_layout.tsx. */
function Gate({ children }: { children: React.ReactNode }) {
  const sec = useSecurity()
  return sec.status === 'ready' && !sec.locked ? <>{children}</> : <Text>closed</Text>
}
/** As Home does. */
const Copy = ({ children }: { children: React.ReactNode }) => <FreshOnly.Provider value={false}>{children}</FreshOnly.Provider>
const open = (children: React.ReactNode) => render(
  <ThemeProvider><QueryClientProvider client={queryClient}><AuthProvider><SecurityProvider><Gate><Copy>{children}</Copy></Gate></SecurityProvider></AuthProvider></QueryClientProvider></ThemeProvider>,
)
const text = (id: string) => String(screen.getByTestId(id).props.children)

beforeEach(async () => {
  await savedCopy.wipe()
  queryClient.clear()
  Object.assign(mockServer, { rows: { tasks: NEW, user_settings: SETTINGS }, error: null, hold: null })
  mockWrites.length = 0
  mockLockState.value = UNLOCKED
  mockAuth.session = user('u1')
})
afterEach(async () => { release(); await cleanup(); await savedCopy.wipe(); queryClient.clear() })

describe('opening the app', () => {
  it('shows the saved copy at once, then the server\'s rows, which become the next copy', async () => {
    save('u1', 'tasks', OLD); holdServer()
    await open(<Tasks />)
    await waitFor(() => expect(text('tasks')).toBe('Old title (saved)'))
    expect(text('tasks-many')).toBe('Old title (saved)')
    await act(async () => release())
    await waitFor(() => expect(text('tasks')).toBe('New title'))
    expect(text('tasks-many')).toBe('New title')
    await settle()
    expect(mockDisk.get('tasks.copy')).toContain('New title')
  })
  it('with no connection the copy stays on screen; the store does not pass it off as confirmed', async () => {
    save('u1', 'tasks', OLD)
    mockServer.error = new Error('Network request failed')
    await open(<Tasks />)
    await settle(1500) // one automatic retry
    expect(text('tasks')).toBe('Old title (saved)')
    expect(text('tasks-many')).toBe('Old title (saved)')
    expect(savedCopy.offlineSince()).toBe(5)
    expect(store.peek('tasks')).toEqual([])
  })
  it('losing the connection later keeps what was loaded, says so, and is over with the next answer', async () => {
    await open(<><Tasks /><SavedCopyNotice /></>)
    await waitFor(() => expect(text('tasks')).toBe('New title'))
    expect(screen.queryByText(/Can’t reach the server/)).toBeNull()
    mockServer.error = new Error('Network request failed')
    await act(async () => { await store.refetchLoaded() })
    await settle(1500) // one automatic retry
    expect(text('tasks')).toBe('New title')
    expect(text('tasks-many')).toBe('New title')
    expect(screen.getByText(/Can’t reach the server. Showing what was loaded /)).toBeOnTheScreen()
    mockServer.error = null
    await fireEvent.press(screen.getByText(/Tap to try again/))
    await waitFor(() => expect(screen.queryByText(/Can’t reach the server/)).toBeNull())
  })
  it('a screen that was closed while there was no connection does not keep the line up once the rest has loaded again', async () => {
    mockServer.rows.notes = [{ id: 'n1', title: 'A note', updated_at: '1' }]
    function Module() {
      const [open, setOpen] = useState(true)
      return <>{open ? <Tasks table="notes" name="notes" /> : null}<Text onPress={() => setOpen(false)}>Leave</Text></>
    }
    await open(<><Tasks /><Module /><SavedCopyNotice /></>)
    await waitFor(() => expect(text('notes')).toBe('A note'))
    mockServer.error = new Error('Network request failed')
    await act(async () => { await store.refetchLoaded() })
    await settle(1500) // one automatic retry
    expect(screen.getByText(/Can’t reach the server/)).toBeOnTheScreen()
    await fireEvent.press(screen.getByText('Leave'))
    mockServer.error = null
    await fireEvent.press(screen.getByText(/Tap to try again/))
    await waitFor(() => expect(screen.queryByText(/Can’t reach the server/)).toBeNull())
  })
  it('a refusal by the server is shown, also when there were rows', async () => {
    await open(<Tasks />)
    await waitFor(() => expect(text('tasks')).toBe('New title'))
    mockServer.error = Object.assign(new Error('No permission'), { code: '42501' })
    await act(async () => { await store.refetchLoaded() })
    await settle(1500)
    expect(text('tasks')).toBe('error No permission')
    expect(text('tasks-many')).toBe('error No permission')
  })
  it('without a copy it loads as before, and a damaged one is the same as none', async () => {
    mockKey.uid = 'u1'; mockDisk.set('tasks.copy', 'garbage'); holdServer()
    await open(<Tasks />)
    await settle()
    expect(text('tasks')).toBe('loading')
    expect(mockDisk.has('tasks.copy')).toBe(false)
    await act(async () => release())
    await waitFor(() => expect(text('tasks')).toBe('New title'))
  })
})

it('what the person taps on goes by the rows they see, also when those are the copy: a tick is taken back', async () => {
  save('u1', 'habit_logs', [{ id: 'l1', title: 'ticked', habit_id: 'h1', log_date: '2026-12-24', status: 'done', updated_at: '1' }]); holdServer()
  await open(<Tasks table="habit_logs" />)
  await waitFor(() => expect(text('tasks')).toBe('ticked (saved)'))
  await act(async () => { await api.setHabitStatus('h1', '2026-12-24', null) })
  expect(mockWrites).toEqual([['remove', 'habit_logs', 'l1']])
  expect(text('tasks')).toBe(' (saved)')
})

describe('privacy', () => {
  it('a locked app shows and keeps in memory nothing; unlocking shows the copy', async () => {
    save('u1', 'tasks', OLD); holdServer()
    mockLockState.value = { ...UNLOCKED, appLockEnabled: true, locked: true, sessionUnlocked: false }
    let sec: ReturnType<typeof useSecurity>
    const Grab = () => { sec = useSecurity(); return null }
    await render(<ThemeProvider><QueryClientProvider client={queryClient}><AuthProvider><SecurityProvider><Grab /><Gate><Copy><Tasks /></Copy></Gate></SecurityProvider></AuthProvider></QueryClientProvider></ThemeProvider>)
    await settle()
    expect(screen.getByText('closed')).toBeTruthy()
    savedCopy.want('tasks')
    await settle()
    expect(savedCopy.get('tasks')).toBeUndefined()
    mockLockState.value = { ...UNLOCKED, appLockEnabled: true }
    await act(async () => { await sec!.finishUnlock() })
    await waitFor(() => expect(text('tasks')).toBe('Old title (saved)'))
    await act(async () => { await sec!.lockNow() })
    expect(savedCopy.get('tasks')).toBeUndefined()
  })
  it('the copy is opened for the person whose lock was asked about, and only once it is passed', async () => {
    const openFor = jest.spyOn(savedCopy, 'openFor')
    mockLockState.value = { ...UNLOCKED, appLockEnabled: true, locked: true, sessionUnlocked: false }
    await open(<Tasks />)
    await settle()
    expect(openFor).not.toHaveBeenCalled()
    await cleanup()
    mockLockState.value = { ...UNLOCKED, appLockEnabled: true, lockScope: 'modules', lockedModules: ['finance'] }
    await open(<Tasks />)
    await settle()
    expect(openFor.mock.calls[0]![0]).toBe('u1')
    expect(['transactions', 'tasks'].map(openFor.mock.calls[0]![1])).toEqual([true, false])
    openFor.mockRestore()
  })
  it('a module with its own lock is not shown from the copy, not saved again, and its file is removed', async () => {
    save('u1', 'transactions', OLD); save('u1', 'tasks', OLD); holdServer()
    mockLockState.value = { ...UNLOCKED, appLockEnabled: true, lockScope: 'modules', lockedModules: ['finance'] }
    mockServer.rows.transactions = NEW
    await open(<><Tasks /><Tasks table="transactions" name="money" /></>)
    await waitFor(() => expect(text('tasks')).toBe('Old title (saved)'))
    expect(text('money')).toBe('loading')
    await act(async () => release())
    await waitFor(() => expect(text('money')).toBe('New title'))
    await settle()
    expect([...mockDisk.keys()]).toEqual(['tasks.copy'])
  })
  it('signing out removes the copy and its key', async () => {
    save('u1', 'tasks', OLD)
    await open(<Tasks />)
    await waitFor(() => expect(text('tasks')).toBe('New title'))
    await act(async () => { mockAuth.cb!('SIGNED_OUT', null) })
    await settle()
    expect(mockDisk.size).toBe(0)
    expect(mockKey.uid).toBeNull()
  })
  it('a sign-out that never finished is finished at the next start', async () => {
    save('u1', 'tasks', OLD)
    mockAuth.session = null
    await open(<Tasks />)
    await settle()
    expect(mockDisk.size).toBe(0)
  })
  it('a sign-in that cannot be renewed for lack of a connection keeps the copy', async () => {
    save('u1', 'tasks', OLD)
    mockAuth.session = new Error('Network request failed')
    await open(<Tasks />)
    await act(async () => { mockAuth.cb!('INITIAL_SESSION', null) })
    await settle()
    expect(mockDisk.size).toBe(1)
  })
  it('the next person sees nothing of the previous one', async () => {
    save('u1', 'tasks', OLD); save('u1', 'notes', OLD); holdServer()
    mockAuth.session = user('u2')
    await open(<Tasks />)
    await settle()
    expect(text('tasks')).toBe('loading')
    expect(mockDisk.size).toBe(0)
    await act(async () => release())
    await waitFor(() => expect(text('tasks')).toBe('New title'))
  })
})

describe('editing', () => {
  const task = (over: object) => ({ id: 't1', title: 'Old title', status: 'pending', priority: 'medium', description: '', due_date: null, recurrence: 'none', recurrence_until: null, updated_at: '1', ...over })
  function EditScreen() { // what Planner does
    const { rows } = useTable<any>('tasks')
    return <>{rows.map((t) => <Text key={t.id} testID="row">{t.title}</Text>)}<TaskForm visible={!!rows[0]} task={rows[0] ?? null} defaultDate="2026-12-24" onClose={() => {}} {...({} as any)} /></>
  }
  it('a screen with an edit form gets no saved rows, so the form can only open on what the server has', async () => {
    save('u1', 'tasks', [task({})]); holdServer()
    mockServer.rows.tasks = [task({ title: 'Changed on the web', updated_at: '2' })]
    await open(<><Tasks /><FreshOnly.Provider value><EditScreen /></FreshOnly.Provider></>)
    await waitFor(() => expect(text('tasks')).toBe('Old title (saved)'))
    expect(screen.queryByTestId('row')).toBeNull()
    expect(screen.queryByDisplayValue('Old title')).toBeNull()
    await act(async () => release())
    await waitFor(() => expect(screen.getByDisplayValue('Changed on the web')).toBeTruthy())
  })
  it('waiting is the default: a screen has to ask for the copy', () => {
    let value: boolean | undefined
    const Read = () => { value = useContext(FreshOnly); return null }
    return render(<Read />).then(() => expect(value).toBe(true))
  })
})

describe('what acts by itself waits for the server', () => {
  function Job() {
    const fresh = useContext(FreshOnly)
    const { rows, loading } = useTable('tasks')
    const { row } = useSettings()
    const { account } = useHealthAccount()
    return <Text testID="job">{`${fresh} ${loading ? 'loading' : rows.length} ${row ? 'settings' : 'no settings'} ${account ? 'account' : 'no account'}`}</Text>
  }
  it('inside FreshOnly a saved copy counts as loading; the account\'s row is missing until confirmed', async () => {
    save('u1', 'tasks', OLD); save('u1', 'user_settings', SETTINGS); holdServer()
    await open(<><Tasks /><FreshOnly.Provider value><Job /></FreshOnly.Provider></>)
    await waitFor(() => expect(text('tasks')).toBe('Old title (saved)'))
    expect(text('job')).toBe('true loading no settings no account')
    await act(async () => release())
    await waitFor(() => expect(text('job')).toBe('true 1 settings account'))
  })
  it('a bill that is due in the copy is not posted until the server has confirmed it', async () => {
    save('u1', 'recurring_rules', [RULE]); save('u1', 'user_settings', SETTINGS); holdServer()
    mockServer.rows.recurring_rules = [RULE]
    await open(<><Tasks table="recurring_rules" /><RecurringRunner /></>) // also outside FreshOnly: it waits for the account's row
    await waitFor(() => expect(text('tasks')).toContain('(saved)'))
    await settle()
    expect(mockWrites).toEqual([])
    await act(async () => release())
    await waitFor(() => expect(mockWrites).toContainEqual(['insert', 'transactions']))
  })
  it('nor when the server cannot be reached', async () => {
    save('u1', 'recurring_rules', [RULE]); save('u1', 'user_settings', SETTINGS)
    mockServer.error = new Error('Network request failed')
    await open(<><Tasks table="recurring_rules" /><RecurringRunner /></>)
    await settle(1500)
    expect(text('tasks')).toContain('(saved)')
    expect(mockWrites).toEqual([])
  })
})

it('a setting changed on the saved copy keeps what another device changed since', async () => {
  save('u1', 'user_settings', SETTINGS); holdServer()
  mockServer.rows.user_settings = [{ ...SETTINGS[0], habit_prefs: { a: 1, fromWeb: 2 }, updated_at: '2' }]
  let api: ReturnType<typeof useSettings>
  const Grab = () => { api = useSettings(); return <Text testID="s">{JSON.stringify(api.settings.habit_prefs)}</Text> }
  await open(<Grab />)
  await waitFor(() => expect(text('s')).toBe('{"a":1}'))
  await act(async () => { const saving = api!.save({ habit_prefs: { ...api!.settings.habit_prefs, b: 3 } }); release(); await saving })
  expect(mockWrites).toContainEqual(['upsert', 'user_settings', { habit_prefs: { a: 1, fromWeb: 2, b: 3 } }])
})

describe('a setting changed before the account\'s settings have arrived', () => {
  let api: ReturnType<typeof useSettings>
  const Grab = () => { api = useSettings(); return <Text testID="s">{api.loading ? 'loading' : 'here'}</Text> }
  const flip = () => api.save({ notification_prefs: { ...api.settings.notification_prefs, sound: false } })

  it('keeps every other preference of the account instead of putting the defaults over them', async () => {
    holdServer()
    mockServer.rows.user_settings = [{ ...SETTINGS[0], notification_prefs: { sound: true, tasks: false, fromWeb: 2 } }]
    await open(<FreshOnly.Provider value><Grab /></FreshOnly.Provider>)
    expect(text('s')).toBe('loading')
    await act(async () => { const saving = flip(); release(); await saving })
    const sent = (mockWrites as any[]).find((w) => w[1] === 'user_settings')![2]
    expect(sent.notification_prefs).toMatchObject({ sound: false, tasks: false, fromWeb: 2 })
  })
  it('is not saved at all when they cannot be read', async () => {
    mockServer.error = new Error('Network request failed')
    await open(<FreshOnly.Provider value><Grab /></FreshOnly.Provider>)
    await act(async () => { await expect(flip()).rejects.toThrow() })
    expect(mockWrites).toEqual([])
  })
})
