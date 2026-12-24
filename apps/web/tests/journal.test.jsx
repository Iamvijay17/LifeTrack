// The journal and the daily health log with the real store: what has been typed is never lost to a slow connection, another device or another day, and a
// save of the journal sends only what was changed.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const DAY = { journal_entries: 'entry_date', health_logs: 'log_date' }
const server = vi.hoisted(() => ({ rows: {}, sent: [], tick: 0, hold: null, refuse: false }))
vi.mock('@/services/db', () => ({
  isDevMode: false,
  db: {
    list: async (t) => {
      await server.hold
      return structuredClone(server.rows[t] ?? [])
    },
    get: async (t, id) => structuredClone((server.rows[t] ?? []).find((r) => r.id === id) ?? null),
    upsert: async (t, [row]) => {
      server.sent.push(row)
      await server.hold
      if (server.refuse) throw new Error('no')
      const all = (server.rows[t] ??= [])
      let stored = all.find((r) => r[DAY[t]] === row[DAY[t]])
      if (!stored) all.push((stored = { id: `n${all.length}`, content: '', wins: '', mood: null }))
      return [structuredClone(Object.assign(stored, row, { updated_at: stamp() }))]
    },
    subscribe: () => () => {},
  },
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import * as store from '@/hooks/store'
import { DailyLogForm } from '@/features/health/DailyLogForm'
import { Journal } from '@/features/notes/Journal'

const TODAY = '2026-12-24'
const YESTERDAY = '2026-12-23'
const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++server.tick * 1000).toISOString()
const entry = (over = {}) => ({
  id: 'j1',
  user_id: 'u1',
  entry_date: TODAY,
  mood: 3,
  content: 'Morning',
  wins: '',
  updated_at: stamp(),
  ...over,
})
const stored = (over = {}) => server.rows.journal_entries.find((r) => r.entry_date === (over.day ?? TODAY))
const pause = () => {
  let release
  server.hold = new Promise((r) => (release = r))
  return () => act(async () => { server.hold = null; release() }) // prettier-ignore
}
const text = () => screen.getByLabelText('Reflection')
const click = (name) => userEvent.click(screen.getByRole('button', { name }))
const open = async (...rows) => {
  server.rows.journal_entries = rows
  const view = render(<Journal date={TODAY} />)
  await screen.findByLabelText('Reflection')
  return view
}

beforeEach(() => {
  store.resetStore()
  Object.assign(server, { rows: {}, sent: [], tick: 0, hold: null, refuse: false })
})

describe('journal', () => {
  it('typed text stays when the entry changes on another device, and a save sends only that text', async () => {
    await open(entry())
    await userEvent.type(text(), ' and evening')
    act(() =>
      store.patch('journal_entries', [structuredClone(Object.assign(stored(), { mood: 5, wins: 'Shipped it', updated_at: stamp() }))]),
    )
    await waitFor(() => expect(screen.getByLabelText('Wins')).toHaveValue('Shipped it'))
    expect(text()).toHaveValue('Morning and evening')
    await click('Save entry')
    await screen.findByText('Saved')
    expect(server.sent).toEqual([{ entry_date: TODAY, content: 'Morning and evening' }])
  })
  it('a mood does not put back or empty a text this tab has not heard of', async () => {
    await open(entry())
    stored().content = 'A long text from the phone'
    await click('Good')
    await click('Save entry')
    await waitFor(() => expect(stored().mood).toBe(4))
    expect(stored().content).toBe('A long text from the phone')
    expect(server.sent).toEqual([{ entry_date: TODAY, mood: 4 }])
  })
  it('the first save of a day does not empty an entry written elsewhere meanwhile', async () => {
    await open()
    server.rows.journal_entries = [entry({ content: 'Written on the phone' })]
    await click('Good')
    await click('Save entry')
    await waitFor(() => expect(stored().mood).toBe(4))
    expect(stored().content).toBe('Written on the phone')
  })
  it('what was typed stays when the first save of a day is refused', async () => {
    await open()
    await userEvent.type(text(), 'A long day')
    const release = pause()
    server.refuse = true
    await click('Save entry')
    await release()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save entry' })).toBeEnabled())
    expect(text()).toHaveValue('A long day')
  })
  it('there is nothing to type in until the journal has loaded', async () => {
    const release = pause()
    server.rows.journal_entries = [entry()]
    render(<Journal date={TODAY} />)
    expect(screen.queryByLabelText('Reflection')).toBeNull()
    await release()
    expect(await screen.findByLabelText('Reflection')).toHaveValue('Morning')
  })
  it('what is typed while a save is running stays, unsaved', async () => {
    await open(entry())
    await userEvent.type(text(), ' one')
    const release = pause()
    await click('Save entry')
    await userEvent.type(text(), ' two')
    await release()
    await waitFor(() => expect(stored().content).toBe('Morning one'))
    await screen.findByText('Unsaved changes')
    expect(text()).toHaveValue('Morning one two')
    await click('Save entry')
    await screen.findByText('Saved')
    expect(stored().content).toBe('Morning one two')
  })
  it('a save that ends after moving to another day leaves that day alone', async () => {
    const { rerender } = await open(entry(), entry({ id: 'j0', entry_date: YESTERDAY, content: 'Yesterday' }))
    await userEvent.type(text(), ' one')
    const release = pause()
    await click('Save entry')
    rerender(<Journal date={YESTERDAY} />)
    await waitFor(() => expect(text()).toHaveValue('Yesterday'))
    await release()
    await waitFor(() => expect(stored().content).toBe('Morning one'))
    expect(text()).toHaveValue('Yesterday')
  })
})

it('health log: a save that ends after moving to another day leaves that day alone', async () => {
  const log = (day, weight_kg) => ({ id: day, user_id: 'u1', log_date: day, weight_kg, updated_at: stamp() })
  server.rows.health_logs = [log(TODAY, 70), log(YESTERDAY, 71)]
  await store.load?.('health_logs')
  const form = (row) => <DailyLogForm day={row.log_date} today={TODAY} log={row} onDayChange={() => {}} />
  const { rerender } = render(form(server.rows.health_logs[0]))
  const weight = () => screen.getByLabelText(/^weight/i)
  await userEvent.clear(weight())
  await userEvent.type(weight(), '69')
  const release = pause()
  await click('Update log')
  rerender(form(server.rows.health_logs[1]))
  await waitFor(() => expect(weight()).toHaveValue(71))
  await release()
  await waitFor(() => expect(server.rows.health_logs[0].weight_kg).toBe(69))
  expect(weight()).toHaveValue(71)
})
