import { describe, expect, it } from 'vitest'
import { FIELD_SETS, changedFields, formBaseline, reminderEdit, sameValue, sleepEdit } from '../src/formChanges'

describe('sameValue', () => {
  it.each([[1, 1], ['a', 'a'], [null, null], [[1, 2], [1, 2]], [{ a: 1, b: [2] }, { b: [2], a: 1 }], [[], []]])('%j and %j are the same', (a, b) => expect(sameValue(a, b)).toBe(true))
  it.each([
    ['09:00', '09:00:00'], [5, '5'], [null, ''], [null, undefined], [0, false], [[1, 2], [2, 1]], [[1], [1, 2]], [{ a: 1 }, { a: 1, b: undefined }], [{ a: undefined }, { b: 1 }],
    [[], {}], [null, {}], [new Date(0), new Date(1)],
  ])('%j and %j count as different', (a, b) => expect(sameValue(a, b)).toBe(false))
})

describe('changedFields', () => {
  it('returns only what differs, and nothing for an untouched form', () => {
    const row = { id: '1', title: 'A', notes: 'n', tags: ['x'] }
    expect(changedFields('notes', row, { title: 'B', notes: 'n', tags: ['x'] })).toEqual({ title: 'B' })
    expect(changedFields('notes', row, { title: 'A', notes: 'n', tags: ['x'] })).toEqual({})
  })
  it('counts a key the row does not have as changed', () => expect(changedFields('notes', { title: 'A' }, { title: 'A', pinned: undefined })).toEqual({ pinned: undefined }))
  it('sends a whole set when one of it changed, but only the columns the form has', () => {
    const task = { title: 'A', due_date: '2026-12-01', recurrence: 'weekly', recurrence_until: null, start_time: '09:00:00', end_time: '10:00:00' }
    expect(changedFields('tasks', task, { title: 'A', due_date: '2026-12-01', recurrence: 'daily', recurrence_until: null })).toEqual({ due_date: '2026-12-01', recurrence: 'daily', recurrence_until: null })
    expect(changedFields('tasks', task, { ...task, title: 'B' })).toEqual({ title: 'B' })
  })
  it('sets that share a column do not pull each other in', () => {
    const t = { type: 'expense', category: 'Food', amount_paise: 100, note: '' }
    expect(changedFields('transactions', t, { ...t, category: 'Rent' })).toEqual({ type: 'expense', category: 'Rent' })
    expect(changedFields('transactions', t, { ...t, type: 'income' })).toEqual({ type: 'income', category: 'Food', amount_paise: 100 })
  })
  it('every set has at least two columns', () => {
    for (const sets of Object.values(FIELD_SETS)) for (const s of sets) expect(new Set(s).size).toBeGreaterThan(1)
  })
})

describe('formBaseline', () => {
  const row = { id: '1', remind_time: '09:00:00', active: false }
  it('is the stored row as the untouched form would write it', () => expect(formBaseline(row, () => ({ remind_time: '09:00' }))).toEqual({ id: '1', remind_time: '09:00', active: false }))
  it('falls back to the stored row when the form cannot write it', () => {
    expect(formBaseline(row, () => { throw new Error('bad') })).toEqual(row)
    expect(formBaseline(row, () => null)).toEqual(row)
  })
})

describe('edits with a rule of their own', () => {
  const shown = { title: 'Bill', remind_date: '2027-02-28', remind_time: '09:00', repeat: 'monthly', anchor_day: 31, active: true, last_fired_on: null }
  const change = (row, values) => changedFields('reminders', reminderEdit({ row, before: { ...row, ...shown } }).before, values)
  it('a reminder that is on is re-armed only by a new schedule', () => {
    const row = { ...shown, last_fired_on: '2027-01-31' }
    expect(change(row, { ...shown, title: 'B' })).toEqual({ title: 'B' })
    expect(change(row, { ...shown, repeat: 'weekly' })).toEqual({ ...shown, title: undefined, repeat: 'weekly' })
  })
  it('a reminder that is off is switched on by saving it', () => expect(change({ ...shown, active: false }, shown)).toMatchObject({ active: true, last_fired_on: null, remind_date: '2027-02-28' }))
  it('a sleep session is compared as its form shows it', () => {
    const edit = sleepEdit({ id: '1', log_date: '2026-12-24', kind: 'nap', start_time: '13:00:00', end_time: '14:00:00', notes: null })
    expect(changedFields('sleep_sessions', edit.before, { log_date: '2026-12-24', kind: 'nap', start_time: '13:00', end_time: '14:00', notes: 'x' })).toEqual({ notes: 'x' })
    // An hour moved to the evening is still an hour: the length goes along, because another device may have changed it with the times.
    const moved = { start_time: '18:00', end_time: '19:00', duration_minutes: 60 }
    expect(changedFields('sleep_sessions', { ...edit.before, duration_minutes: 60 }, { log_date: '2026-12-24', ...moved })).toEqual({ log_date: '2026-12-24', ...moved })
  })
})
