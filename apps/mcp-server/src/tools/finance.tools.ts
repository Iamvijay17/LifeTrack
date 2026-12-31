// Finance. Only the records the app keeps: amount, type, category, date, note and the payment method's label. No account or card details exist in
// LifeTrack, and none are accepted. Changes to money are previewed first and saved only with the confirmation token.
import { z } from 'zod'
import { transactionFormSchema, transactionToForm, transactionToPayload, TX_PAYMENT_METHODS, TX_TYPES } from '@lifetrack/schemas'
import {
  budgetAlert, budgetForMonth, categoryBreakdown, categoryBudgets, CATEGORIES_BY_TYPE, filterTransactions, summarize,
} from '@lifetrack/core/finance'
import type { Row } from '@lifetrack/types'
import type { CategoryBudget, CategoryShare } from '@lifetrack/types/core'
import { formatMoney, monthStart } from '@lifetrack/utils'
import { amount, confirmation, day, id, month, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import { defineTool, money, period, round, type ToolContext } from './shared'

type Txn = Row<'transactions'>
const view = (t: Txn) => ({
  transaction_id: t.id, date: t.txn_date, type: t.type, amount: money(t.amount_paise), category: t.category, payment_method: t.payment_method ?? null, note: t.note || null,
})
const shares = (rows: Txn[]) =>
  categoryBreakdown(rows).map((c: CategoryShare) => ({ category: c.category, amount: money(c.paise), share: round(c.share, 2) }))
const monthOf = (ctx: ToolContext, value?: string) => (value ? `${value}-01` : monthStart(ctx.today))

/** The app's categories for this type, plus any the person has already used. */
async function categoriesFor(ctx: ToolContext, type: string): Promise<string[]> {
  const used = (await ctx.data.rows('transactions')).filter((t) => t.type === type).map((t) => t.category)
  return [...new Set([...((CATEGORIES_BY_TYPE as Record<string, string[]>)[type] ?? []), ...used])]
}
async function matchCategory(ctx: ToolContext, type: string, value: string): Promise<string> {
  const all = await categoriesFor(ctx, type)
  const found = all.find((c) => c.toLowerCase() === value.trim().toLowerCase())
  if (!found) throw new ToolError(`"${value}" is not a ${type} category. Choose one of: ${all.join(', ')}.`)
  return found
}
const parse = (form: unknown) => {
  const result = transactionFormSchema.safeParse(form)
  if (!result.success) throw new ToolError(result.error.issues.map((i) => i.message).join(' '))
  return transactionToPayload(result.data)
}

/** First call: the preview and a token. Second call with that token: `save`. */
async function confirmed(ctx: ToolContext, tool: string, change: unknown, token: string | undefined, preview: Record<string, unknown>, save: () => Promise<Record<string, unknown>>) {
  if (!token) {
    ctx.note.preview = true
    return {
      saved: false,
      needs_confirmation: true,
      preview,
      confirmation_token: ctx.confirmations.issue(ctx.principal.userId, tool, change),
      next_step: 'Nothing has been saved. Show this to the person; if they agree, call the tool again with exactly the same arguments plus confirmation_token. The token expires in 5 minutes.',
    }
  }
  if (!ctx.confirmations.use(token, ctx.principal.userId, tool, change)) {
    throw new ToolError('That confirmation is not valid any more (expired, used, or the details changed). Ask for a new preview by calling without confirmation_token.', 'confirmation_invalid', 'denied')
  }
  return save()
}

export async function financeSummary(ctx: ToolContext, wanted?: string) {
  const first = monthOf(ctx, wanted)
  const [tx, budgets, goals] = await Promise.all([ctx.data.rows('transactions'), ctx.data.rows('budgets'), ctx.data.rows('savings_goals')])
  const sum = summarize(tx, first.slice(0, 7), budgetForMonth(budgets, first, ctx.settings.monthly_budget_paise))
  const inMonth = tx.filter((t) => t.txn_date.startsWith(first.slice(0, 7)))
  return {
    month: first.slice(0, 7),
    currency: ctx.settings.currency,
    income: money(sum.income), expense: money(sum.expense), savings: money(sum.savings), net: money(sum.net),
    budget: money(sum.budget || null), budget_remaining: money(sum.remaining), budget_used: round(sum.budgetUsed, 2),
    transactions: sum.count,
    top_categories: shares(inMonth).slice(0, 6),
    savings_goals: goals.map((g) => ({ name: g.name, saved: money(g.saved_paise), target: money(g.target_paise), target_date: g.target_date ?? null })),
  }
}

export const financeTools = [
  defineTool({ name: 'get_finance_summary', lock: ['finance'], input: z.object({ month: month.optional() }), run: (args, ctx) => financeSummary(ctx, args.month) }),

  defineTool({
    name: 'get_monthly_expenses',
    lock: ['finance'],
    input: z.object({ month: month.optional() }),
    run: async (args, ctx) => {
      const key = monthOf(ctx, args.month).slice(0, 7)
      const expenses = (await ctx.data.rows('transactions')).filter((t) => t.type === 'expense' && t.txn_date.startsWith(key))
      const byDay = new Map<string, number>()
      for (const t of expenses) byDay.set(t.txn_date, (byDay.get(t.txn_date) ?? 0) + t.amount_paise)
      return {
        month: key,
        currency: ctx.settings.currency,
        total: money(expenses.reduce((a, t) => a + t.amount_paise, 0)),
        count: expenses.length,
        by_category: shares(expenses),
        by_day: [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, paise]) => ({ date, amount: money(paise) })),
        largest: [...expenses].sort((a, b) => b.amount_paise - a.amount_paise).slice(0, 5).map(view),
      }
    },
  }),

  defineTool({
    name: 'get_transactions',
    lock: ['finance'],
    input: z.object({
      from: day.optional(), to: day.optional(), type: z.enum(TX_TYPES).optional(), category: text(60).optional(),
      search: text(100).optional().describe('Matches note, category and payment method.'), limit: z.number().int().min(1).max(100).optional(),
    }),
    run: async (args, ctx) => {
      const range = period(ctx, args, 30)
      const found: Txn[] = filterTransactions(await ctx.data.rows('transactions'), { from: range.from, to: range.to, type: args.type, q: args.search })
      const all = found.filter((t) => !args.category || t.category.toLowerCase() === args.category.toLowerCase())
      const limit = args.limit ?? 50
      return { ...range, currency: ctx.settings.currency, matching: all.length, more_available: all.length > limit, transactions: all.slice(0, limit).map(view) }
    },
  }),

  defineTool({
    name: 'add_expense',
    lock: ['finance'],
    input: z.object({
      amount: amount.describe('In the account currency, for example 249.50'),
      category: text(60).describe('For example Food, Travel, Shopping, Bills.'),
      date: day.optional().describe('Default: today.'),
      payment_method: z.enum(TX_PAYMENT_METHODS).optional(),
      note: text(300).optional(),
      confirmation_token: confirmation,
    }),
    run: async (args, ctx) => {
      const row = parse({
        type: 'expense', amount: args.amount, category: await matchCategory(ctx, 'expense', args.category), txn_date: args.date ?? ctx.today,
        payment_method: args.payment_method ?? 'Other', note: args.note ?? '',
      })
      const shown = { action: 'add expense', amount: formatMoney(row.amount_paise, ctx.settings.currency), category: row.category, date: row.txn_date, payment_method: row.payment_method, note: row.note || null }
      return confirmed(ctx, 'add_expense', row, args.confirmation_token, shown, async () => {
        return { saved: true, ...view(await ctx.data.api.saveRow('transactions', null, row)) }
      })
    },
  }),

  defineTool({
    name: 'update_transaction',
    lock: ['finance'],
    input: z.object({
      transaction_id: id,
      amount: amount.optional(), category: text(60).optional(), date: day.optional(), payment_method: z.enum(TX_PAYMENT_METHODS).optional(), note: text(300).optional(),
      confirmation_token: confirmation,
    }),
    run: async (args, ctx) => {
      const current = await ctx.data.one('transactions', args.transaction_id)
      if (!current) throw new ToolError('That transaction was not found.', 'not_found')
      if ([args.amount, args.category, args.date, args.payment_method, args.note].every((v) => v === undefined)) throw new ToolError('Say what to change.')
      const before = transactionToForm(current)
      const next = parse({
        ...before,
        amount: args.amount ?? before.amount,
        category: args.category === undefined ? current.category : await matchCategory(ctx, current.type, args.category),
        txn_date: args.date ?? current.txn_date,
        payment_method: args.payment_method ?? before.payment_method,
        note: args.note ?? before.note,
      })
      const fmt = (t: Pick<Txn, 'amount_paise' | 'category' | 'txn_date' | 'payment_method' | 'note'>) => ({ amount: formatMoney(t.amount_paise, ctx.settings.currency), category: t.category, date: t.txn_date, payment_method: t.payment_method ?? null, note: t.note || null })
      // The record's version is part of what is confirmed: if it changed since the preview, the token no longer matches.
      const change = { id: current.id, version: current.updated_at ?? null, next }
      return confirmed(ctx, 'update_transaction', change, args.confirmation_token, { action: 'change transaction', from: fmt(current), to: fmt(next) }, async () => {
        const saved = await ctx.data.adapter.update('transactions', current.id, next, current.updated_at ? { ifUpdatedAt: current.updated_at } : {})
        return { saved: true, ...view(saved) }
      })
    },
  }),

  defineTool({
    name: 'get_budget_status',
    lock: ['finance'],
    input: z.object({ month: month.optional() }),
    run: async (args, ctx) => {
      const first = monthOf(ctx, args.month)
      const [tx, budgets] = await Promise.all([ctx.data.rows('transactions'), ctx.data.rows('budgets')])
      const sum = summarize(tx, first.slice(0, 7), budgetForMonth(budgets, first, ctx.settings.monthly_budget_paise))
      const alert = budgetAlert(sum)
      return {
        month: first.slice(0, 7),
        currency: ctx.settings.currency,
        overall: sum.budget ? { budget: money(sum.budget), spent: money(sum.expense), remaining: money(sum.remaining), used: round(sum.budgetUsed, 2) } : null,
        warning: alert ? (alert.level === 'danger' ? `Over budget by ${formatMoney(alert.overBy!, ctx.settings.currency)}` : `${alert.percent}% of the budget used`) : null,
        categories: (categoryBudgets(budgets, tx, first) as CategoryBudget[]).map((c) => ({ category: c.category, budget: money(c.allocated), spent: money(c.spent), remaining: money(c.remaining), used: round(c.used, 2) })),
      }
    },
  }),
]
