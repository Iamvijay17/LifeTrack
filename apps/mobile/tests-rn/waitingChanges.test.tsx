import { Alert, AppState, Text } from 'react-native'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'

// Changes made without a connection, as the person meets them: in the lists, in the line under the app, in the list behind it, and when they sign out.
// The app's own store, sync and hooks run over an in-memory database with the real rules; only the server, the sign-in and the files are replaced.
const mockUser = 'u1'
jest.mock('../src/lib/supabase', () => {
  const { createTestServer } = jest.requireActual('@lifetrack/data/testing/offlineDevice')
  const server = createTestServer('u1')
  ;(globalThis as any).__server = server
  return { db: server.db, supabase: null, authService: { deleteAccount: async () => { (globalThis as any).__deleted = true }, updatePassword: async () => {} } }
})
jest.mock('../src/lib/security', () => ({ security: null }))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: mockUser } }, loading: false, email: 'a@b.c', displayName: 'A' }) }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('../src/features/appUpdate/AppUpdateProvider', () => ({ useOptionalAppUpdate: () => null }))
jest.mock('../src/features/smart/BannerSlot', () => ({ BannerSlot: () => null }))
// The real provider renders nothing until the native side reports the insets.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)

import More from '../app/(app)/(tabs)/more'
import { connection } from '../src/data/connection'
import { queryClient, store } from '../src/data/client'
import { sync } from '../src/data/syncDevice'
import { useTable } from '../src/data/useTable'
import { AccountSection } from '../src/features/settings/parts'
import { useTables } from '../src/hooks/useTables'
import { signOutCleanly } from '../src/lib/signOut'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { SavedCopyNotice, useNotice } from '../src/ui/SavedCopyNotice'
import type { Insert, TableName } from '../src/data/rows'

const server = (globalThis as any).__server
/** The system says that the app went to the background, came back… (data/client.ts listens from the start). */
const listeners = (AppState.addEventListener as jest.Mock).mock.calls.map(([, listener]) => listener)
const appIs = (state: string) => act(async () => { for (const l of listeners) l(state) })
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const app = (children: React.ReactNode) => render(<ThemeProvider><QueryClientProvider client={queryClient}>{children}</QueryClientProvider></ThemeProvider>)
/** Everything the list of tasks ever showed, by both hooks. */
let seen: string[][] = []
function Tasks() {
  const one = useTable<any>('tasks').rows.map((r) => r.title)
  const many = useTables('tasks', 'habits').data.tasks.map((r) => r.title)
  seen.push(one, many)
  return <><Text testID="tasks">{one.join()}</Text><Text testID="room">{String(useNotice())}</Text></>
}
const tasks = () => screen.getByTestId('tasks').props.children
const line = () => screen.queryByText(/waiting to be saved|need.* your attention|Saving/)
const alert = jest.spyOn(Alert, 'alert')
/** The next question on the screen gets this answer. */
const answer = (text: string) => alert.mockImplementationOnce((_t, _m, buttons) => buttons!.find((b) => b.text === text)!.onPress!())
const offline = (yes: boolean) => { server.online = !yes }
const add = (row: object, table: TableName = 'tasks') => act(async () => { await store.insert(table, row as Insert<TableName>) })
const back = () => act(async () => { offline(false); sync.tryNow(); await new Promise((r) => setTimeout(r, 50)) })
const openList = () => fireEvent.press(line()!)
const entries = () => screen.queryAllByTestId('waiting-change')

beforeEach(async () => {
  jest.clearAllMocks()
  seen = []
  offline(false)
  await sync.wipe(mockUser)
  sync.setOwner(mockUser)
  sync.setAccess(true)
  for (const t of ['tasks', 'habits', 'habit_logs']) await server.other.removeMany(t, server.rows(t).map((r: any) => r.id))
})
afterEach(async () => {
  await cleanup()
  sync.setOwner(null)
  connection.reached()
  queryClient.clear()
})

it('a task added without a connection is in the list at once and stays there while it is sent; the line comes and goes', async () => {
  await server.other.insert('tasks', [{ title: 'Old' }])
  await app(<><Tasks /><SavedCopyNotice /></>)
  await waitFor(() => expect(tasks()).toBe('Old'))
  expect(line()).toBeNull()
  expect(screen.getByTestId('room').props.children).toBe('false')
  offline(true)
  await add({ title: 'Milk' })
  expect(tasks()).toBe('Old,Milk')
  expect(screen.getByText('Can’t reach the server. 1 change is waiting to be saved. Tap to see it.')).toBeOnTheScreen()
  expect(screen.getByTestId('room').props.children).toBe('true')
  expect(server.rows('tasks')).toHaveLength(1)
  seen = []
  await back()
  await waitFor(() => expect(line()).toBeNull())
  expect(server.rows('tasks').map((r: any) => r.title)).toEqual(['Old', 'Milk'])
  expect(tasks()).toBe('Old,Milk')
  for (const list of seen) expect(list).toEqual(['Old', 'Milk'])
})

const Alone = {
  useTable: () => <Text testID="tasks">{useTable<any>('tasks').rows.map((r) => r.title).join()}</Text>,
  useTables: () => <Text testID="tasks">{useTables('tasks').data.tasks.map((r) => r.title).join()}</Text>,
}
it.each(Object.entries(Alone))('a list made with %s alone hears of a change that waits', async (_hook, List) => {
  await server.other.insert('tasks', [{ title: 'Old' }])
  await app(<List />)
  await waitFor(() => expect(tasks()).toBe('Old'))
  offline(true)
  await add({ title: 'Milk' })
  expect(tasks()).toBe('Old,Milk')
})

describe('when it is tried again', () => {
  it('not while the app is in the background; at once when it is back', async () => {
    offline(true)
    await add({ title: 'Milk' })
    await appIs('background')
    offline(false)
    await wait(400)
    expect(server.rows('tasks')).toEqual([])
    await appIs('active')
    await wait(20)
    expect(server.rows('tasks')).toHaveLength(1)
  })
  it('the notification shade over the app is not the background', async () => {
    offline(true)
    await add({ title: 'Milk' })
    await appIs('inactive')
    offline(false)
    await waitFor(() => expect(server.rows('tasks')).toHaveLength(1))
    await appIs('active')
  })
  it('a table that could not be loaded loads by itself once the server answers again, and is kept as long as the app runs', async () => {
    await server.other.insert('tasks', [{ title: 'Old' }])
    offline(true)
    connection.lost()
    await app(<Tasks />)
    await waitFor(() => expect(queryClient.getQueryState(['table', 'tasks'])).toMatchObject({ status: 'error', fetchStatus: 'idle' }), { timeout: 3000 })
    offline(false)
    await act(async () => { connection.reached() })
    await waitFor(() => expect(tasks()).toBe('Old'))
    expect(queryClient.getQueryCache().find({ queryKey: ['table', 'tasks'] })!.gcTime).toBe(Infinity)
  })
})

describe('the list behind the line', () => {
  it('older data on screen as well: the line tells of the changes, the list also how old the data is, and "Try now" does both', async () => {
    await server.other.insert('tasks', [{ title: 'Old' }])
    await app(<><Tasks /><SavedCopyNotice /></>)
    await waitFor(() => expect(tasks()).toBe('Old'))
    offline(true)
    await act(async () => { void store.refetchLoaded() })
    await waitFor(() => expect(screen.getByText(/^Can’t reach the server. Showing what was loaded /)).toBeOnTheScreen(), { timeout: 3000 })
    await add({ title: 'Milk' })
    expect(line()).toBeOnTheScreen()
    expect(screen.queryByText(/Showing what was loaded/)).toBeNull()
    await openList()
    expect(screen.getByText(/^Showing what was loaded /)).toBeOnTheScreen()
    await wait(300) // the first try by itself has failed; the next is seconds away
    offline(false)
    await fireEvent.press(screen.getByRole('button', { name: 'Try now' }))
    await wait(50)
    expect(server.rows('tasks')).toHaveLength(2)
    expect(screen.queryByText(/^Showing what was loaded /)).toBeNull()
  })
  it('nothing waits any more, but the connection is still gone: "Try now" loads what is new', async () => {
    await server.other.insert('tasks', [{ title: 'Old' }])
    await app(<><Tasks /><SavedCopyNotice /></>)
    await waitFor(() => expect(tasks()).toBe('Old'))
    offline(true)
    await add({ title: 'Milk' })
    await openList()
    await act(async () => { sync.discard(sync.entries()[0]!.id) })
    await waitFor(() => expect(entries()).toHaveLength(0))
    await server.other.insert('tasks', [{ title: 'From the web' }])
    offline(false)
    await fireEvent.press(screen.getByRole('button', { name: 'Try now' }))
    await waitFor(() => expect(tasks()).toBe('Old,From the web'))
  })
  it('names every change, says where it stands, and empties when all is saved', async () => {
    await server.other.insert('habits', [{ id: 'h1', name: 'Read' }])
    await store.load('habits')
    await app(<SavedCopyNotice />)
    offline(true)
    await add({ title: 'Milk' })
    await act(async () => { await store.upsert('habit_logs', { habit_id: 'h1', log_date: '2026-12-24', status: 'done' }, { onConflict: 'habit_id,log_date' }) })
    await openList()
    expect(screen.getByText('Changes on this phone')).toBeOnTheScreen()
    expect(screen.getByText(/Your changes are kept on this phone and saved when the connection is back/)).toBeOnTheScreen()
    const [task, tick] = entries()
    expect(within(task!).getByText('Milk')).toBeOnTheScreen()
    expect(within(task!).getByText('New task · just now')).toBeOnTheScreen()
    expect(within(task!).getByText(/^Waiting to/)).toBeOnTheScreen()
    expect(within(tick!).getByText('Read')).toBeOnTheScreen()
    expect(within(tick!).getByText('Habit ticked, 24 Dec · just now')).toBeOnTheScreen()
    offline(false)
    await fireEvent.press(screen.getByRole('button', { name: 'Try now' }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(screen.getByText('Everything is saved to your account.')).toBeOnTheScreen()
    expect(server.rows('habit_logs')).toHaveLength(1)
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!)
    expect(screen.queryByText('Changes on this phone')).toBeNull()
  })
  it('a change the server refuses can be tried again, or thrown away after a question', async () => {
    const no = () => Object.assign(new Error('That is not allowed'), { code: '23514' })
    await app(<><Tasks /><SavedCopyNotice /></>)
    offline(true)
    await add({ title: 'Milk' })
    server.refuse = [no(), no()]
    await back()
    expect(screen.getByText('1 change needs your attention. Tap to see it.')).toBeOnTheScreen()
    await openList()
    expect(screen.getByText('Could not be saved')).toBeOnTheScreen()
    expect(screen.getByText('One of the values is not allowed.')).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('button', { name: 'Try again: Milk' }))
    await waitFor(() => expect(server.refuse).toHaveLength(0))
    await waitFor(() => expect(screen.getByText('Could not be saved')).toBeOnTheScreen())
    answer('Cancel')
    await fireEvent.press(screen.getByRole('button', { name: 'Discard: Milk' }))
    expect(alert.mock.calls[0]![0]).toBe('Discard this change?')
    expect(entries()).toHaveLength(1)
    answer('Discard')
    await fireEvent.press(screen.getByRole('button', { name: 'Discard: Milk' }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(tasks()).toBe('')
    expect(server.rows('tasks')).toEqual([])
  })
  const both = async (mine: () => Promise<unknown>, theirs: object) => {
    const [row] = await server.other.insert('tasks', [{ id: 't1', title: 'Call', notes: 'old' }])
    await store.load('tasks')
    await app(<><Tasks /><SavedCopyNotice /></>)
    offline(true)
    await act(async () => { await mine() })
    await server.other.update('tasks', row.id, theirs)
    await back()
    expect(screen.getByText('1 change needs your attention. Tap to see it.')).toBeOnTheScreen()
    await openList()
    expect(screen.getByText('Needs your choice')).toBeOnTheScreen()
  }
  it('the same task changed here and elsewhere: the person picks, field by field', async () => {
    await both(() => store.update('tasks', 't1', { title: 'Call the bank', notes: 'mine' }), { title: 'Call the school', notes: 'theirs' })
    const version = (label: string) => screen.getByRole('radio', { name: label })
    expect(version('This phone: Call the bank')).toBeChecked()
    expect(version('Other device: Call the school')).not.toBeChecked()
    await fireEvent.press(version('Other device: Call the school'))
    expect(version('This phone: Call the bank')).not.toBeChecked()
    expect(version('This phone: mine')).toBeChecked()
    await fireEvent.press(screen.getByRole('button', { name: /^Save my choices/ }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(server.rows('tasks')).toMatchObject([{ title: 'Call the school', notes: 'mine' }])
    expect(tasks()).toBe('Call the school')
  })
  it('the other device can win as a whole', async () => {
    await both(() => store.update('tasks', 't1', { title: 'mine' }), { title: 'theirs' })
    await fireEvent.press(screen.getByRole('button', { name: /^Keep other device/ }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(tasks()).toBe('theirs')
  })
  it.each([['Keep it', ['theirs']], ['Delete anyway', []]])('deleted here, changed elsewhere: %s', async (choice, left) => {
    await both(() => store.remove('tasks', 't1'), { title: 'theirs' })
    expect(screen.getByText('You deleted this without a connection, but it was changed on another device.')).toBeOnTheScreen()
    expect(screen.queryByRole('radio')).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${choice}`) }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(server.rows('tasks').map((r: any) => r.title)).toEqual(left)
  })
  it('changed here, deleted elsewhere: it can be brought back', async () => {
    await server.other.insert('tasks', [{ id: 't1', title: 'Call' }])
    await store.load('tasks')
    await app(<><Tasks /><SavedCopyNotice /></>)
    offline(true)
    await act(async () => { await store.update('tasks', 't1', { title: 'mine' }) })
    await server.other.remove('tasks', 't1')
    await back()
    await openList()
    expect(screen.getByText('You changed this without a connection, but it was deleted on another device.')).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('button', { name: /^Restore my version/ }))
    await waitFor(() => expect(entries()).toHaveLength(0))
    expect(tasks()).toBe('mine')
  })
})

describe('leaving with changes that are not saved', () => {
  const signOut = async () => { await fireEvent.press(screen.getByRole('button', { name: 'Sign out' })); await act(async () => {}) }
  it.each([['More', <More />], ['Settings', <AccountSection />]])('%s: signing out asks first', async (_name, page) => {
    await app(page)
    offline(true)
    await add({ title: 'Milk' })
    answer('Cancel')
    await signOut()
    expect(alert.mock.calls[0]!.slice(0, 2)).toEqual(['1 change is not saved yet', 'It stays on this phone, encrypted, and is saved the next time you sign in to this account here.'])
    expect(signOutCleanly).not.toHaveBeenCalled()
    answer('Sign out')
    await signOut()
    expect(signOutCleanly).toHaveBeenCalledTimes(1)
    expect(await sync.count(mockUser)).toBe(1)
  })
  it('nothing waits, or it cannot be counted: no question', async () => {
    await app(<More />)
    await signOut()
    expect(signOutCleanly).toHaveBeenCalledTimes(1)
    const count = jest.spyOn(sync, 'count').mockRejectedValueOnce(new Error('files'))
    await signOut()
    expect(count).toHaveBeenCalledTimes(1)
    expect(signOutCleanly).toHaveBeenCalledTimes(2)
    expect(alert).not.toHaveBeenCalled()
  })
  it('deleting the account says that they go too, and removes them', async () => {
    await app(<AccountSection />)
    offline(true)
    await add({ title: 'Milk' })
    await fireEvent.press(screen.getByRole('button', { name: 'Delete account…' }))
    expect(screen.getByText('1 change made without a connection is not saved yet. It is deleted too.')).toBeOnTheScreen()
    await fireEvent.changeText(screen.getByLabelText(/^Type .* to confirm$/), 'DELETE')
    await fireEvent.press(screen.getByRole('button', { name: 'Delete everything' }))
    await waitFor(async () => expect(await sync.count(mockUser)).toBe(0))
    expect((globalThis as any).__deleted).toBe(true)
  })
})
