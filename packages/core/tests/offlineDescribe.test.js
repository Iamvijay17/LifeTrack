import { describe, expect, it } from 'vitest'
import { describeEntry, fieldLabel, showValue, timeAgo } from '../src/offlineDescribe.js'

describe('waiting changes in plain words', () => {
  it('says what was done to what', () => {
    expect(describeEntry({ table: 'tasks', kind: 'insert', rows: [{ title: 'Call the bank' }] })).toEqual({ title: 'Call the bank', what: 'New task' })
    expect(describeEntry({ table: 'journal_entries', kind: 'upsert', rows: [{ entry_date: '2026-12-24' }] })).toEqual({ title: '2026-12-24', what: 'Saved journal entry' })
    expect(describeEntry({ table: 'tasks', kind: 'update', patch: { status: 'done' }, base: { title: 'Gym' } })).toEqual({ title: 'Gym', what: 'Edited task' })
    expect(describeEntry({ table: 'notes', kind: 'remove', conflict: { server: { title: 'Ideas' } } })).toEqual({ title: 'Ideas', what: 'Deleted note' })
    expect(describeEntry({ table: 'notes', kind: 'remove', base: null })).toEqual({ title: 'a note', what: 'Deleted note' })
    expect(describeEntry({ table: 'notes', kind: 'other' }).what).toBe('Change')
  })
  it('names a field and shows its value, money as money', () => {
    expect([fieldLabel('due_date'), fieldLabel('amount_paise')]).toEqual(['Due date', 'Amount'])
    expect([showValue(null), showValue(''), showValue(0), showValue(['a']), showValue(15000, 'amount_paise')]).toEqual(['—', '—', '0', '["a"]', '₹150'])
  })
  it('says how long ago', () => {
    const ago = (s) => timeAgo(0, s * 1000)
    expect([ago(5), ago(120), ago(7200), ago(200000)]).toEqual(['just now', '2 min ago', '2 h ago', '2 d ago'])
    expect(timeAgo(Date.now())).toBe('just now')
  })
})
