// GENERATED from packages/core/src/bills.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Bills and subscriptions: the money-out half of the recurring rules (see recurring.js), arranged by when each one is due. No I/O and no table of its own:
// a bill IS a recurring expense rule, and a subscription is one filed under the Subscriptions category.
//  - The app posts a bill by itself on its due date while it is open. "Mark as paid" posts that same occurrence sooner (api.payRecurring), under the
//    same unique key, so whichever happens first wins and the other does nothing.
import { addDays, compareNames, compareText, diffDays, fmtDay } from '@lifetrack/utils'
import { dueOccurrences, occurrenceRow, ruleSchedule, ruleStatus, ruleTitle, togglePatch } from './recurring.js'

export const SUBSCRIPTION_CATEGORY = 'Subscriptions'
export const isBill = (rule) => rule.type === 'expense'
export const isSubscription = (rule) => isBill(rule) && rule.category.trim().toLowerCase() === SUBSCRIPTION_CATEGORY.toLowerCase()

export const BILL_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'bills', label: 'Bills' },
  { value: 'subscriptions', label: 'Subscriptions' },
]
/** @template T @param {T[]} rules @param {string} [filter] @returns {T[]} */
export const filterBills = (rules, filter = 'all') => rules.filter((r) => isBill(r) && (filter === 'all' || isSubscription(r) === (filter === 'subscriptions')))

// ---- what it costs
/** Charges in a plain year. Averages on purpose: a real year holds 52 or 53 weekly charges and 365 or 366 daily ones. */
export const CHARGES_PER_YEAR = { daily: 365, weekly: 52, monthly: 12, yearly: 1 }
export const yearlyPaise = (rule) => rule.amount_paise * (CHARGES_PER_YEAR[rule.frequency] ?? 0)
export const monthlyPaise = (rule) => Math.round(yearlyPaise(rule) / 12)
/** Totals of the bills that are running; paused and ended ones cost nothing. Rounded once, on the total, so twelve months never drift from the year. */
export function billTotals(rules) {
  const live = rules.filter((r) => isBill(r) && ruleStatus(r) === 'active')
  const of = (list) => {
    const yearly = list.reduce((a, r) => a + yearlyPaise(r), 0)
    return { count: list.length, monthly: Math.round(yearly / 12), yearly }
  }
  return { ...of(live), subscriptions: of(live.filter(isSubscription)) }
}

// ---- when it is due
/** "Due soon" is the coming week. */
export const SOON_DAYS = 7
/**
 * How early a bill can be marked as paid. Always less than half its cycle, so once a charge is recorded the next one is out of reach and a second
 * click (or a second device) cannot pay a cycle ahead by accident.
 */
export const PAY_AHEAD_DAYS = { daily: 0, weekly: 3, monthly: 14, yearly: 60 }
export const canMarkPaid = (rule, today) => isBill(rule) && ruleStatus(rule) === 'active' && diffDays(rule.next_date, today) <= (PAY_AHEAD_DAYS[rule.frequency] ?? 0)

/** 'overdue' | 'today' | 'soon' | 'later' | 'paused' | 'ended' */
export function billState(rule, today) {
  const status = ruleStatus(rule)
  if (status !== 'active') return status
  const days = diffDays(rule.next_date, today)
  return days < 0 ? 'overdue' : days === 0 ? 'today' : days <= SOON_DAYS ? 'soon' : 'later'
}

/** "2 days overdue", "Due today", "Due tomorrow", "Due in 5 days", "Due 25 Jan 2027", "Paused", "Ended 15 Nov 2026". */
export function dueLabel(rule, today) {
  const state = billState(rule, today)
  if (state === 'paused' || state === 'ended') return ruleSchedule(rule)
  const days = diffDays(rule.next_date, today)
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`
  if (days === 0) return 'Due today'
  if (days === 1) return 'Due tomorrow'
  return days <= SOON_DAYS ? `Due in ${days} days` : `Due ${fmtDay(rule.next_date, 'd MMM yyyy')}`
}

const GROUPS = [
  { key: 'overdue', label: 'Overdue', states: ['overdue'] },
  { key: 'soon', label: 'Due soon', states: ['today', 'soon'] },
  { key: 'later', label: 'Later', states: ['later'] },
  { key: 'paused', label: 'Paused', states: ['paused'] },
  { key: 'ended', label: 'Cancelled and ended', states: ['ended'] },
]

/**
 * The bills list: groups with something in them, soonest first (ended ones most recent first).
 * Each row: { rule, title, state, due, owed: unposted charges up to today, subscription, canPay, lastPaid: the due date last recorded or null }.
 */
export function billGroups(rules, transactions, today, filter = 'all') {
  const last = new Map()
  for (const t of transactions)
    if (t.recurring_rule_id && t.recurring_date > (last.get(t.recurring_rule_id) ?? '')) last.set(t.recurring_rule_id, t.recurring_date)
  const rows = filterBills(rules, filter).map((rule) => ({
    rule,
    title: ruleTitle(rule),
    state: billState(rule, today),
    due: dueLabel(rule, today),
    owed: dueOccurrences(rule, today).length,
    subscription: isSubscription(rule),
    canPay: canMarkPaid(rule, today),
    lastPaid: last.get(rule.id) ?? null,
  }))
  const byDue = (a, b) => compareText(a.rule.next_date, b.rule.next_date) || compareNames(a.title, b.title)
  const byEnd = (a, b) => compareText(b.rule.end_date ?? '', a.rule.end_date ?? '') || compareNames(a.title, b.title)
  return GROUPS.map(({ key, label, states }) => ({ key, label, rows: rows.filter((r) => states.includes(r.state)).sort(key === 'ended' ? byEnd : byDue) })).filter((g) => g.rows.length)
}

// ---- what the buttons change
/** The day the payment is recorded on: today when paid early, otherwise the day it was due, which is also where the automatic poster would put it. */
export const paidOn = (rule, today) => (rule.next_date < today ? rule.next_date : today)
/** The transaction for marking the next charge as paid: the automatic poster's own row for that occurrence, so the database accepts only one of them. */
export const paymentRow = (rule, today) => ({ ...occurrenceRow(rule, rule.next_date), txn_date: paidOn(rule, today) })
/** Cancelling ends the rule before its next charge. What it already posted stays, and so does the row, so it can be restarted. */
export function cancelPatch(rule, today) {
  const before = addDays(rule.next_date, -1)
  return { active: false, end_date: before < today ? before : today }
}
/** Starting an ended bill again: no end date, from its next date that has not passed. */
export const restartPatch = (rule, today) => ({ ...togglePatch({ ...rule, active: false }, today), end_date: null })
