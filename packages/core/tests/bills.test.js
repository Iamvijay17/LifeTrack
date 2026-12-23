import { describe, expect, it } from 'vitest'
import { formatMoney } from '@lifetrack/utils'
import { PAY_AHEAD_DAYS, billGroups, billState, billTotals, canMarkPaid, cancelPatch, dueLabel, filterBills, isSubscription, monthlyPaise, paidOn, paymentRow, restartPatch, yearlyPaise } from '../src/bills'
import { afterPost, dueOccurrences, nextRecurringDate, occurrenceRow, ruleStatus } from '../src/recurring'

const TODAY = '2026-11-11'
const rule = (o) => ({ id: 'r1', type: 'expense', amount_paise: 120000, category: 'Bills', payment_method: 'UPI', note: 'Rent', frequency: 'monthly', anchor_day: 20, next_date: '2026-11-20', end_date: null, active: true, ...o })

describe('what is a bill', () => {
  it('recurring expenses are bills; income and savings are not; the category makes a subscription', () => {
    const rules = [rule({ id: 'rent' }), rule({ id: 'tv', category: ' subscriptions ' }), rule({ id: 'pay', type: 'income', category: 'Salary' }), rule({ id: 'sip', type: 'savings', category: 'Subscriptions' })]
    expect(filterBills(rules).map((r) => r.id)).toEqual(['rent', 'tv'])
    expect(filterBills(rules, 'subscriptions').map((r) => r.id)).toEqual(['tv'])
    expect(filterBills(rules, 'bills').map((r) => r.id)).toEqual(['rent'])
    expect(isSubscription(rules[3])).toBe(false)
  })
})

describe('totals', () => {
  it('normalises every frequency to a year and a month', () => {
    const of = (frequency, amount_paise) => [yearlyPaise(rule({ frequency, amount_paise })), monthlyPaise(rule({ frequency, amount_paise }))]
    expect(of('daily', 6000)).toEqual([2190000, 182500])
    expect(of('weekly', 30000)).toEqual([1560000, 130000])
    expect(of('monthly', 120000)).toEqual([1440000, 120000])
    expect(of('yearly', 149900)).toEqual([149900, 12492])
  })
  it('counts running bills only, with subscriptions as a part of the whole', () => {
    const t = billTotals([
      rule(),
      rule({ id: 'tv', category: 'Subscriptions', amount_paise: 64900 }),
      rule({ id: 'paused', active: false }),
      rule({ id: 'ended', end_date: '2026-11-01' }),
      rule({ id: 'salary', type: 'income', category: 'Salary', amount_paise: 9000000 }),
    ])
    expect(t).toEqual({ count: 2, monthly: 184900, yearly: 2218800, subscriptions: { count: 1, monthly: 64900, yearly: 778800 } })
    expect(formatMoney(t.monthly, 'INR')).toBe('₹1,849')
    expect(billTotals([])).toEqual({ count: 0, monthly: 0, yearly: 0, subscriptions: { count: 0, monthly: 0, yearly: 0 } })
  })
  it('rounds once: three yearly bills of 100 paise are 25 a month, not 24', () => {
    const t = billTotals([1, 2, 3].map((id) => rule({ id, frequency: 'yearly', amount_paise: 100 })))
    expect(t).toMatchObject({ monthly: 25, yearly: 300 })
  })
})

describe('when it is due', () => {
  it('state and wording', () => {
    const at = (next_date, o) => [billState(rule({ next_date, ...o }), TODAY), dueLabel(rule({ next_date, ...o }), TODAY)]
    expect(at('2026-11-09')).toEqual(['overdue', '2 days overdue'])
    expect(at('2026-11-10')).toEqual(['overdue', '1 day overdue'])
    expect(at('2026-11-11')).toEqual(['today', 'Due today'])
    expect(at('2026-11-12')).toEqual(['soon', 'Due tomorrow'])
    expect(at('2026-11-18')).toEqual(['soon', 'Due in 7 days'])
    expect(at('2026-11-19')).toEqual(['later', 'Due 19 Nov 2026'])
    expect(at('2026-11-09', { active: false })).toEqual(['paused', 'Paused'])
    expect(at('2026-12-20', { end_date: '2026-11-30' })).toEqual(['ended', 'Ended 30 Nov 2026'])
  })
  it('groups by due date, soonest first, leaves out empty groups, and shows the last charge recorded', () => {
    const rules = [
      rule({ id: 'far', note: 'Insurance', next_date: '2027-02-01', frequency: 'yearly' }),
      rule({ id: 'b', note: 'Water', next_date: '2026-11-14' }),
      rule({ id: 'a', note: 'Phone', next_date: '2026-11-12' }),
      rule({ id: 'late', note: 'Milk', next_date: '2026-11-09', frequency: 'daily' }),
      rule({ id: 'off', note: 'Gym', active: false }),
    ]
    const posted = [{ recurring_rule_id: 'a', recurring_date: '2026-10-12' }, { recurring_rule_id: 'a', recurring_date: '2026-09-12' }, { recurring_rule_id: null, recurring_date: null }]
    const groups = billGroups(rules, posted, TODAY)
    expect(groups.map((g) => [g.key, g.rows.map((r) => r.title)])).toEqual([['overdue', ['Milk']], ['soon', ['Phone', 'Water']], ['later', ['Insurance']], ['paused', ['Gym']]])
    expect(groups[0].rows[0].owed).toBe(3) // the 9th, 10th and 11th
    expect(groups[1].rows.map((r) => r.lastPaid)).toEqual(['2026-10-12', null])
    expect(billGroups(rules, posted, TODAY, 'subscriptions')).toEqual([])
  })
})

describe('marking as paid', () => {
  it('is offered close to the due date, never for paused, ended or income rules', () => {
    expect(canMarkPaid(rule({ next_date: '2026-11-25' }), TODAY)).toBe(true) // 14 days
    expect(canMarkPaid(rule({ next_date: '2026-11-26' }), TODAY)).toBe(false)
    expect(canMarkPaid(rule({ next_date: '2026-11-01' }), TODAY)).toBe(true)
    expect(canMarkPaid(rule({ active: false }), TODAY)).toBe(false)
    expect(canMarkPaid(rule({ end_date: '2026-11-15' }), TODAY)).toBe(false)
    expect(canMarkPaid(rule({ type: 'income' }), TODAY)).toBe(false)
  })
  it('once paid, the next charge is out of reach whatever the frequency, across month ends and leap years', () => {
    for (const frequency of Object.keys(PAY_AHEAD_DAYS))
      for (const due of ['2026-11-20', '2027-01-31', '2028-01-31', '2028-02-29', '2028-12-31']) {
        const r = rule({ frequency, next_date: due, anchor_day: Number(due.slice(8)) })
        expect(canMarkPaid(r, due)).toBe(true)
        expect(canMarkPaid({ ...r, ...afterPost(r, due) }, due)).toBe(false)
      }
  })
  it('is the automatic poster’s own row, dated the day it was paid', () => {
    const early = rule({ next_date: '2026-11-20' })
    expect(paymentRow(early, TODAY)).toEqual({ ...occurrenceRow(early, '2026-11-20'), txn_date: TODAY })
    expect(paidOn(rule({ next_date: '2026-11-05' }), TODAY)).toBe('2026-11-05') // overdue: the day it was due, as the poster would
  })
  it('keeps the intended day through short months and leap years', () => {
    const r = rule({ next_date: '2028-01-31', anchor_day: 31 })
    const feb = { ...r, ...afterPost(r, r.next_date) }
    expect(feb.next_date).toBe('2028-02-29')
    expect(afterPost(feb, feb.next_date).next_date).toBe('2028-03-31')
    expect(nextRecurringDate('2028-02-29', 'yearly', 29)).toBe('2029-02-28')
    expect(nextRecurringDate('2031-02-28', 'yearly', 29)).toBe('2032-02-29')
    expect(nextRecurringDate('2026-12-28', 'weekly', 28)).toBe('2027-01-04')
  })
})

describe('cancel and restart', () => {
  it('cancelling ends it now, whether the charge is ahead, due today or overdue, and nothing more posts', () => {
    for (const [next_date, end_date] of [['2026-12-20', TODAY], [TODAY, '2026-11-10'], ['2026-11-05', '2026-11-04']]) {
      const r = { ...rule({ next_date }), ...cancelPatch(rule({ next_date }), TODAY) }
      expect(r.end_date).toBe(end_date)
      expect(ruleStatus(r)).toBe('ended')
      expect(dueOccurrences({ ...r, active: true }, '2030-01-01')).toEqual([])
    }
  })
  it('restarting runs from the next date that has not passed', () => {
    const r = { ...rule({ next_date: '2026-08-31', anchor_day: 31 }), active: false, end_date: '2026-08-30' }
    expect(restartPatch(r, TODAY)).toEqual({ active: true, next_date: '2026-11-30', end_date: null })
  })
})
