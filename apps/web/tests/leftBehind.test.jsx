// What stays in this browser once the person's data, or their account, is deleted: nothing of it, neither on the disk nor on its way to the server.
import 'fake-indexeddb/auto'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('@/services/auth', () => ({ auth: { deleteAccount: async () => (await import('@/sync')).stop() } })) // what the sign-out that comes with it does
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', email: 'ann@example.com' } }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { toast } from 'sonner'
import { fill, refuse, server } from '@lifetrack/data/testing/tableServer'
import { EraseCard } from '@/features/export/EraseCard'
import { readQueries, readViewed, rememberQuery, rememberViewed } from '@/features/search/history'
import { AccountCard } from '@/features/settings/AccountCard'
import * as store from '@/hooks/store'
import { setUserId } from '@/services/session'
import * as sync from '@/sync'
import { idb } from '@/sync/idb'
import { flushSnapshot, saveSnapshot } from '@/sync/snapshots'
import { startEmpty } from './savesKit'

const kept = async () => ({ copies: (await idb.entries('snapshots')).length, waiting: (await idb.entries('outbox')).length })
const confirm = async (open, word, button) => {
  await userEvent.click(screen.getByRole('button', { name: open }))
  await userEvent.type(screen.getByLabelText(`Type ${word} to confirm`), word)
  await userEvent.click(screen.getByRole('button', { name: button }))
}

let online = true
beforeEach(async () => {
  startEmpty()
  localStorage.clear()
  vi.clearAllMocks()
  setUserId('u1')
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  await sync.start('u1')
  // A copy of a page that is not open now, a task written without a connection that the server refused, and what was opened and searched for.
  fill({ tasks: [{ title: 'Pay rent' }], notes: [{ title: 'Salary' }] })
  saveSnapshot('u1', 'notes', server.rows.notes)
  await flushSnapshot('u1', 'notes')
  online = false
  await store.insert('tasks', { title: 'Written on the train' })
  online = true
  refuse()
  await sync.syncNow()
  rememberQuery('salary')
  rememberViewed({ id: 'notes-1', kind: 'note', label: 'Salary', to: '/notes?note=notes-1', module: 'notes' })
  expect(await kept()).toEqual({ copies: 1, waiting: 1 })
})
afterEach(async () => {
  online = true
  await sync.wipeAll('u1')
  sync.stop()
})

it('erasing all data: nothing is left to look at, and nothing that waits brings a part of it back', async () => {
  const [{ id }] = sync.entries()
  render(<EraseCard />)
  await confirm(/Erase all data/, 'ERASE', 'Erase everything')
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect([server.rows.tasks, server.rows.notes]).toEqual([[], []])
  expect([readQueries(), readViewed(), sync.entries()]).toEqual([[], [], []])
  await sync.retry(id)
  expect(server.rows.tasks).toEqual([])
  expect(await kept()).toEqual({ copies: 0, waiting: 0 })
})
it('it erases nothing here while the server cannot be reached', async () => {
  server.reads = Promise.reject(new TypeError('Failed to fetch'))
  server.reads.catch(() => {}) // nobody has asked yet
  render(<EraseCard />)
  await confirm(/Erase all data/, 'ERASE', 'Erase everything')
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  server.reads = null
  expect(readQueries()).toEqual(['salary'])
  expect(await kept()).toEqual({ copies: 1, waiting: 1 })
})
it('deleting the account: the copies and what still waited to be sent go too', async () => {
  render(
    <MemoryRouter>
      <AccountCard />
    </MemoryRouter>,
  )
  await confirm(/Delete account/, 'DELETE', 'Delete everything')
  await waitFor(async () => expect(await kept()).toEqual({ copies: 0, waiting: 0 }))
})
