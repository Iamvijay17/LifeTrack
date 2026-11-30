// The web's finance entry point: everything shared with mobile, plus the helpers only the web screens use.
import { monthKey, monthEnd } from '@lifetrack/utils'
import { dailySeries } from '../finance'

export * from '../finance'

// ------------------------------------------------------------- month helpers
export const monthTransactions = (transactions, mk) => transactions.filter((t) => monthKey(t.txn_date) === mk)

/** The budget that applies to a month: that month's override if there is one, else the default from settings. */
export function resolveBudget(budgets, monthStartDate, defaultPaise) {
  const override = budgets.find((b) => b.month === monthStartDate && b.category === '')
  return { paise: override ? override.amount_paise : defaultPaise, isOverride: !!override }
}

/** Savings as a whole percentage of income, or null when there is no income to compare with. */
export const savingsRate = (sum) => (sum.income ? Math.round((sum.savings / sum.income) * 100) : null)

/** Daily expense series for a month — the whole month, or only up to today when viewing the current month. */
export function spendingDays(transactions, monthStartDate, today) {
  const end = monthEnd(monthStartDate)
  const to = end > today && monthKey(monthStartDate) === monthKey(today) ? today : end
  return dailySeries(transactions, monthStartDate, to)
}

export const transactionCategories = (transactions) => [...new Set(transactions.map((t) => t.category))]
