import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as backup from '@/services/backup'
import * as csv from '@/services/csv'
import { integrations } from '@/services/integrations'
import { markRestore, unfinishedRestore } from '@/services/restoreMarker'
import * as sync from '@/sync'
import { openSyncCenter } from '@/components/sync/syncCenterState'
import { db, freshBackend, renderApp, signedInUser } from './components/helpers'

vi.mock('@/services/backup', async (real) => ({ ...(await real()) }))
vi.mock('@/services/csv', async (real) => ({ ...(await real()) }))
vi.mock('@/sync', async (real) => ({ ...(await real()) }))

let user
beforeEach(async () => {
  vi.restoreAllMocks()
  openSyncCenter(false) // it lives outside React: left open, its window would cover the page of the next test
  await freshBackend()
  await signedInUser()
  user = userEvent.setup()
})
const choose = async (text) =>
  user.upload(await screen.findByTestId('import-file'), new File([text], 'mine.json', { type: 'application/json' }))

describe('the backup card', () => {
  it('says what is not in a backup, and which changes on this device were not in the one just made', async () => {
    const save = vi.spyOn(csv, 'download').mockImplementation(() => {})
    await db.insert('tasks', [{ title: 'Mine' }])
    vi.spyOn(sync, 'entries').mockReturnValue([{}])
    renderApp('/export')
    await user.click(await screen.findByText('What is not in a backup'))
    expect(screen.getByText(/password, PIN, fingerprint/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: /export json backup/i }))
    expect(await screen.findByText(/1 change made here is not in that backup/)).toBeVisible()
    expect(backup.parseBackup(save.mock.calls[0][1]).tables.tasks[0].title).toBe('Mine')
    await user.click(screen.getByRole('button', { name: /see what is waiting/i }))
    expect(await screen.findByRole('dialog')).toBeVisible()
  })

  it('counts what is new, different and the same, then restores', async () => {
    const [task] = await db.insert('tasks', [{ title: 'Old' }])
    const file = backup.backupText(await backup.buildExport())
    await db.update('tasks', task.id, { title: 'New' })
    renderApp('/export')
    await choose(file)
    const dialog = await screen.findByRole('dialog', { name: 'Restore backup?' })
    expect(within(dialog).getByText('Tasks')).toBeVisible()
    expect(within(dialog).getByTestId('restore-plan')).toHaveTextContent(/1 are different here now/)
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }))
    expect(await screen.findByText('Backup restored')).toBeInTheDocument()
    expect((await db.get('tasks', task.id)).title).toBe('Old')
  })

  it('lists what could not be restored with the reason, and can try again', async () => {
    const file = backup.backupText(await backup.buildExport())
    vi.spyOn(backup, 'importBackup')
      .mockResolvedValueOnce([{ table: 'Habits', name: 'Read', reason: 'One of the values is not allowed.' }])
      .mockResolvedValueOnce([])
    renderApp('/export')
    await choose(file)
    await user.click(await screen.findByRole('button', { name: 'Restore' }))
    const list = await screen.findByTestId('restore-refused')
    expect(list).toHaveTextContent('Read · Habits')
    expect(list).toHaveTextContent('One of the values is not allowed.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByTestId('restore-refused')).not.toBeInTheDocument())
  })

  it('reminds of a restore that did not finish, on the page and when the app is opened', async () => {
    markRestore({ name: 'mine.json', done: 1200, total: 5000 })
    const { unmount } = renderApp('/export')
    expect(await screen.findByText(/1,200 of 5,000 records are in/)).toHaveTextContent('mine.json')
    unmount()
    const second = renderApp('/planner')
    expect(await screen.findByText('Your last restore did not finish')).toBeInTheDocument()
    second.unmount()
    renderApp('/export')
    await user.click(within((await screen.findByText(/1,200 of 5,000/)).closest('p')).getByRole('button', { name: 'Dismiss' }))
    expect(unfinishedRestore()).toBeNull()
  })

  it('erases everything', async () => {
    await db.insert('tasks', [{ title: 'Mine' }])
    renderApp('/export')
    await user.click(await screen.findByRole('button', { name: /erase all data/i }))
    await user.type(await screen.findByRole('textbox'), 'ERASE')
    await user.click(screen.getByRole('button', { name: 'Erase everything' }))
    expect(await screen.findByText(/All your data was erased/)).toBeInTheDocument()
    expect(await db.count('tasks')).toBe(0)
  })
})

it('a backup too large for Google Drive is refused before it is sent', async () => {
  await expect(integrations.backup('x'.repeat(26 * 1024 * 1024))).rejects.toThrow(/too large for Google Drive.*Data Export/)
})
