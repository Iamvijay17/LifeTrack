// Job Switch with the real store: what has been entered is not lost to a refused save, a slow connection or another device. (The kit is savesKit.jsx.)
import 'fake-indexeddb/auto'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { elsewhere, refuse, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, click, open, row, slow, startEmpty, type } from './savesKit'
import * as sync from '@/sync'
import { PrepChecklist, usePrepChecklist } from '@/features/jobs/PrepChecklist'
import { applicationItems } from '@/features/jobs/contextMenu'

beforeEach(startEmpty)
const item = (id, text, done = false) => ({ id, text, done })
const app = (o) => ({ company: 'Acme', job_title: 'Dev', status: 'interested', applied_date: null, prep_checklist: [], ...o })
const texts = (i = 0) => row('job_applications', i).prep_checklist.map((x) => x.text)

describe('the preparation list', () => {
  const Prep = ({ app }) => {
    const checklist = usePrepChecklist(app)
    return (
      <>
        <PrepChecklist checklist={checklist} />
        <button onClick={checklist.applyTemplate}>Use template</button>
      </>
    )
  }
  const show = (apps, i = 0) => open({ job_applications: apps }, 'job_applications', (rows) => <Prep app={rows[i]} />, 'Add')
  const add = async (text) => {
    await type('New prep item', text)
    await click('Add')
  }
  const tick = (name) => userEvent.click(screen.getByRole('checkbox', { name }))
  const list = (i = 0) => row('job_applications', i).prep_checklist
  const two = [item('p1', 'Resume'), item('p2', 'System design')]
  it('adds, ticks and removes items; a blank one is not added', async () => {
    await show([app({ prep_checklist: two })])
    await tick('Resume')
    await add('Mock interview')
    await waitFor(() => expect(texts()).toEqual(['Resume', 'System design', 'Mock interview']))
    expect(screen.getByLabelText('New prep item')).toHaveValue('')
    await click('Remove System design')
    await click('Remove')
    await waitFor(() => expect(list()).toMatchObject([{ text: 'Resume', done: true }, { text: 'Mock interview' }]))
    const sent = server.sent.length
    await add('   ')
    expect(server.sent).toHaveLength(sent)
  })
  it('asks before it removes an item', async () => {
    await show([app({ prep_checklist: two })])
    await click('Remove System design')
    expect(await screen.findByRole('dialog')).toHaveTextContent('System design')
    await click('Cancel')
    expect(texts()).toEqual(['Resume', 'System design'])
    await click('Remove System design')
    await click('Remove')
    await waitFor(() => expect(texts()).toEqual(['Resume']))
  })
  it('the template joins what another device has added meanwhile', async () => {
    await show([app()])
    elsewhere('job_applications', { prep_checklist: [item('p3', 'From the phone')] })
    await click('Use template')
    await waitFor(() => expect(list().length).toBeGreaterThan(3))
    expect(texts()[0]).toBe('From the phone')
  })
  it('two items ticked one after the other are both ticked', async () => {
    await show([app({ prep_checklist: two })])
    const go = slow()
    await tick('Resume')
    await tick('System design')
    await go()
    await waitFor(() => expect(list().map((x) => x.done)).toEqual([true, true]))
  })
  it('an item that could not be saved stays in the field', async () => {
    await show([app()])
    refuse()
    await add('Read the job post')
    await waitFor(() => expect(server.sent).toHaveLength(1))
    await waitFor(() => expect(screen.getByLabelText('New prep item')).toHaveValue('Read the job post'))
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
  it('keeps the items another device added and ticked', async () => {
    await show([app({ prep_checklist: two })])
    elsewhere('job_applications', {
      prep_checklist: [item('p1', 'Resume'), item('p2', 'System design', true), item('p3', 'From the phone')],
    })
    await tick('Resume')
    await waitFor(() => expect(list()[0].done).toBe(true))
    expect(list()).toEqual([item('p1', 'Resume', true), item('p2', 'System design', true), item('p3', 'From the phone')])
    expect(await screen.findByText('From the phone')).toBeInTheDocument()
  })
  it('an item added and ticked while it is being saved is ticked', async () => {
    await show([app()])
    const go = slow()
    await add('Mock interview')
    await screen.findByRole('checkbox', { name: 'Mock interview' })
    await tick('Mock interview')
    await go()
    await waitFor(() => expect(list()).toMatchObject([{ text: 'Mock interview', done: true }]))
  })
  it('a change that is still being saved never reaches the application opened next', async () => {
    const { rerender } = await show([app({ prep_checklist: [item('a1', 'For Acme')] }), app({ company: 'Globex' })])
    const go = slow()
    await tick('For Acme')
    rerender((rows) => <Prep app={rows[1]} />)
    await add('For Globex')
    await go()
    await waitFor(() => expect(texts(1)).toEqual(['For Globex']))
    expect(texts(0)).toEqual(['For Acme'])
  })
  describe('offline', () => {
    let online = true
    beforeEach(async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
      await sync.start('u1')
    })
    afterEach(async () => {
      online = true
      await sync.wipeAll('u1')
      await sync.stop()
    })
    it('a tick is kept and sent later; one made before that keeps it', async () => {
      await show([app({ prep_checklist: two })])
      online = false
      await tick('Resume')
      await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Resume' })).toBeChecked())
      expect(list()[0].done).toBe(false)
      online = true // but the first tick is still waiting to be sent
      await tick('System design')
      await waitFor(() => expect(list().map((x) => x.done)).toEqual([true, true]))
      await act(() => sync.syncNow())
      expect(list().map((x) => x.done)).toEqual([true, true])
    })
  })
})

describe('undoing a status change', () => {
  const move = async (stored, to) => {
    await open({ job_applications: [app(stored)] }, 'job_applications', () => <button>Ready</button>, 'Ready')
    const menu = applicationItems(row('job_applications'), { today: TODAY })
    const choice = menu.find((m) => m.label === 'Update status').items()
    return choice.find((m) => m.label === to).onSelect()
  }
  it('takes back the applied date it filled in', async () => {
    const done = await move({}, 'Applied')
    expect(row('job_applications')).toMatchObject({ status: 'applied', applied_date: TODAY })
    await done.undo()
    expect(row('job_applications')).toMatchObject({ status: 'interested', applied_date: null })
  })
  it('leaves an application without an applied date as it was', async () => {
    const done = await move({ status: 'applied' }, 'Interview')
    await done.undo()
    expect(row('job_applications')).toMatchObject({ status: 'applied', applied_date: null })
  })
})
