// Edit forms with the real store: another device changes the row while the form is open. Saving must send only what was changed in the form,
// compared with the row the form was filled from, not with the row as the list has it by then.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const server = vi.hoisted(() => ({ rows: {}, sent: [], tick: 0 }))
vi.mock('@/services/db', () => ({
  isDevMode: false,
  db: {
    list: async (t) => structuredClone(server.rows[t] ?? []),
    get: async (t, id) => structuredClone((server.rows[t] ?? []).find((r) => r.id === id) ?? null),
    update: async (t, id, patch) => {
      server.sent.push([t, patch])
      return structuredClone(Object.assign(find(t, id), patch, { updated_at: stamp() }))
    },
    subscribe: () => () => {},
  },
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { pickOption } from './pickers'
import * as store from '@/hooks/store'
import { TaskDialog } from '@/features/planner/TaskDialog'
import { TransactionDialog } from '@/features/finance/TransactionDialog'
import { ReminderDialog } from '@/features/notifications/ReminderDialog'
import { SessionDialog } from '@/features/learning/SessionDialog'
import { ItemDialog } from '@/features/calendar/ItemDialog'
import { HabitDialog } from '@/features/habits/HabitDialog'

const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++server.tick * 1000).toISOString()
const find = (t, id) => server.rows[t].find((r) => r.id === id)
/** A change saved on another device that reaches this one while the form is open. */
const elsewhere = (t, id, patch) => act(() => store.patch(t, [structuredClone(Object.assign(find(t, id), patch, { updated_at: stamp() }))]))
const onDone = vi.fn()

function Edit({ table, Dialog, name, ...props }) {
  const { rows } = store.useTable(table)
  return rows.length ? <Dialog open onOpenChange={onDone} today="2026-12-24" {...{ [name]: rows[0] }} {...props} /> : null
}
const open = async (table, row, Dialog, name, props = {}) => {
  server.rows = { [table]: [{ id: 'r1', user_id: 'u1', created_at: stamp(), updated_at: stamp(), ...row }] }
  render(<Edit table={table} Dialog={Dialog} name={name} {...props} />)
  await screen.findByRole('dialog')
}
const type = async (label, text) => {
  const box = screen.getByLabelText(label)
  await userEvent.clear(box)
  await userEvent.type(box, text)
}
const save = async () => {
  await userEvent.click(screen.getByRole('button', { name: /^save/i }))
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(false))
}

const TASK = {
  title: 'Pay rent',
  notes: '',
  category: 'Personal',
  priority: 'medium',
  status: 'pending',
  due_date: '2026-12-24',
  recurrence: 'none',
  recurrence_until: null,
  start_time: '09:00:00',
  end_time: '10:00:00',
  alert_minutes: [],
}

beforeEach(() => {
  store.resetStore()
  onDone.mockReset()
  Object.assign(server, { rows: {}, sent: [], tick: 0 })
})

describe('an edit form open while another device saves', () => {
  it('task: a new title does not put the old due date and time back', async () => {
    await open('tasks', TASK, TaskDialog, 'task')
    elsewhere('tasks', 'r1', { due_date: '2026-12-30', start_time: '14:00:00', end_time: '15:00:00' })
    await type('Title', 'Pay the rent')
    await save()
    expect(server.sent).toEqual([['tasks', { title: 'Pay the rent' }]])
    expect(find('tasks', 'r1')).toMatchObject({ title: 'Pay the rent', due_date: '2026-12-30', start_time: '14:00:00' })
  })
  it('task: a new repeat goes with its date', async () => {
    await open('tasks', TASK, TaskDialog, 'task')
    elsewhere('tasks', 'r1', { due_date: null, start_time: null, end_time: null })
    await pickOption(userEvent, screen.getByLabelText('Repeat'), 'weekly')
    await save()
    expect(server.sent).toEqual([['tasks', { due_date: '2026-12-24', recurrence: 'weekly', recurrence_until: null }]])
  })
  it('nothing changed: nothing is sent and the form closes, even when the row changed meanwhile', async () => {
    await open('tasks', TASK, TaskDialog, 'task')
    elsewhere('tasks', 'r1', { title: 'Renamed elsewhere', due_date: null, start_time: null, end_time: null })
    await save()
    expect(server.sent).toEqual([])
    expect(find('tasks', 'r1').title).toBe('Renamed elsewhere')
  })
  it('transaction (useEntityForm): a new note keeps the amount corrected elsewhere', async () => {
    const txn = { type: 'expense', amount_paise: 50000, category: 'Food', txn_date: '2026-12-24', payment_method: 'UPI', note: '' }
    await open('transactions', txn, TransactionDialog, 'txn', { transactions: [] })
    elsewhere('transactions', 'r1', { amount_paise: 55000, category: 'Bills' })
    await type(/note/i, 'Lunch')
    await save()
    expect(server.sent).toEqual([['transactions', { note: 'Lunch' }]])
    expect(find('transactions', 'r1')).toMatchObject({ note: 'Lunch', amount_paise: 55000, category: 'Bills' })
  })
  it('a task edited on the calendar: a new title keeps the date moved elsewhere', async () => {
    const day = { start_time: null, end_time: null, color: null, location: '' }
    server.rows = { tasks: [{ id: 'r1', user_id: 'u1', updated_at: stamp(), ...TASK, ...day }] }
    function Calendar() {
      const { rows } = store.useTable('tasks')
      const state = rows.length ? { item: { key: 't:r1', id: 'r1', kind: 'task', title: rows[0].title, row: rows[0] } } : null
      return state && <ItemDialog open onOpenChange={onDone} state={state} prefs={{ timezone: 'Asia/Kolkata' }} today="2026-12-24" />
    }
    render(<Calendar />)
    await screen.findByRole('dialog')
    elsewhere('tasks', 'r1', { due_date: '2026-12-30' })
    await type('Title', 'Pay the rent')
    await save()
    expect(server.sent).toEqual([['tasks', { title: 'Pay the rent' }]])
  })
  const REMINDER = {
    kind: 'custom',
    title: 'Bill',
    remind_date: '2027-02-28',
    remind_time: '09:00:00',
    repeat: 'monthly',
    anchor_day: 31,
    priority: 'normal',
    body: '',
  }
  it('reminder: new wording keeps the date moved elsewhere and the day the series aims for', async () => {
    await open('reminders', { ...REMINDER, active: true, last_fired_on: '2027-01-31' }, ReminderDialog, 'reminder')
    elsewhere('reminders', 'r1', { remind_date: '2027-03-05', anchor_day: 5 })
    await type('Remind me to', 'Pay the bill')
    await save()
    expect(server.sent).toEqual([['reminders', { title: 'Pay the bill' }]])
  })
  it('reminder: saving one that is off switches it on again, with its date', async () => {
    await open('reminders', { ...REMINDER, repeat: 'none', active: false, last_fired_on: '2026-12-01' }, ReminderDialog, 'reminder')
    await save()
    expect(server.sent).toHaveLength(1)
    expect(server.sent[0][1]).toMatchObject({
      active: true,
      last_fired_on: null,
      remind_date: '2027-02-28',
      remind_time: '09:00',
      repeat: 'none',
    })
  })
  it('study session: new notes do not round a timer session to whole minutes', async () => {
    const session = {
      goal_id: null,
      topic_id: null,
      session_date: '2026-12-24',
      duration_seconds: 1530,
      problems_solved: 0,
      notes: '',
      status: 'completed',
      source: 'timer',
    }
    await open('study_sessions', session, SessionDialog, 'session', { goals: [], topics: [] })
    await type(/notes/i, 'Graphs')
    await save()
    expect(server.sent).toEqual([['study_sessions', { notes: 'Graphs' }]])
  })
  it('habit: a new name keeps the schedule changed elsewhere', async () => {
    const habit = {
      name: 'Read',
      description: '',
      color: '#14B8A6',
      frequency: 'daily',
      days_of_week: [],
      rest_days: [0],
      weekly_target: 3,
      start_date: '2026-01-01',
      archived_at: null,
    }
    await open('habits', habit, HabitDialog, 'habit')
    elsewhere('habits', 'r1', { frequency: 'weekly', weekly_target: 5, rest_days: [] })
    await type('Name', 'Read books')
    await save()
    expect(server.sent).toEqual([['habits', { name: 'Read books' }]])
  })
})
