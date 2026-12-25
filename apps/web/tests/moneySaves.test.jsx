// Finance with the real store: what has been entered is not lost to another device or a forgotten button. (The kit is savesKit.jsx.)
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { toast } from 'sonner'
import { AppError } from '@lifetrack/data'
import { addedElsewhere, db, elsewhere, loseAnswer, server } from '@lifetrack/data/testing/tableServer'
import { pickOption } from './pickers'
import { TODAY, click, open, row, startEmpty, type } from './savesKit'
import { BudgetDialog } from '@/features/finance/BudgetDialog'
import { CategoryBudgetDialog } from '@/features/finance/CategoryBudgetDialog'
import { CategoryBudgets } from '@/features/finance/CategoryBudgets'
import { SavingsGoals } from '@/features/finance/SavingsGoals'
import { TransactionDialog } from '@/features/finance/TransactionDialog'

beforeEach(startEmpty)
const budget = (month, category, amount_paise) => ({ month, category, amount_paise })

it('a new category that was typed is saved, also without its own Add button', async () => {
  await open({}, null, () => <TransactionDialog open txn={null} transactions={[]} today={TODAY} onOpenChange={() => {}} />, 'Save')
  await userEvent.type(screen.getByLabelText(/^Amount/), '250')
  await pickOption(userEvent, screen.getByLabelText('Category'), '__add_new__')
  await userEvent.type(screen.getByPlaceholderText('New category name'), 'Gifts')
  await click('Save')
  await waitFor(() => expect(server.rows.transactions).toHaveLength(1))
  expect(row('transactions')).toMatchObject({ category: 'Gifts', amount_paise: 25000 })
})
it('changing the type closes a new category being typed, so the form shows what it saves', async () => {
  await open({}, null, () => <TransactionDialog open txn={null} transactions={[]} today={TODAY} onOpenChange={() => {}} />, 'Save')
  await userEvent.type(screen.getByLabelText(/^Amount/), '250')
  await pickOption(userEvent, screen.getByLabelText('Category'), '__add_new__')
  await userEvent.type(screen.getByPlaceholderText('New category name'), 'Gifts')
  await userEvent.click(screen.getByText('Income'))
  expect(screen.queryByPlaceholderText('New category name')).toBeNull()
  await click('Save')
  await waitFor(() => expect(server.rows.transactions).toHaveLength(1))
  expect(row('transactions')).toMatchObject({ type: 'income', category: 'Salary' })
})
it('copying last month’s budgets keeps the one another device has set meanwhile', async () => {
  const view = (rows) => (
    <CategoryBudgets budgets={rows} transactions={[]} month="2026-12-01" overallPaise={0} money={(p) => `₹${p / 100}`} />
  )
  const last = [budget('2026-11-01', 'Food', 500000), budget('2026-11-01', 'Travel', 200000)]
  await open({ budgets: last }, 'budgets', view, /Copy last month/)
  addedElsewhere('budgets', budget('2026-12-01', 'Food', 800000))
  await click(/Copy last month/)
  const now = (category) => server.rows.budgets.find((b) => b.month === '2026-12-01' && b.category === category)?.amount_paise
  await waitFor(() => expect(now('Travel')).toBe(200000))
  expect(now('Food')).toBe(800000)
  await screen.findByText(/of ₹8000/)
})
it('a budget saved unchanged keeps the amount set on another device', async () => {
  const done = vi.fn()
  const view = (rows) => (
    <CategoryBudgetDialog
      open
      budget={{ id: rows[0].id, category: 'Food', allocated: rows[0].amount_paise }}
      month="2026-12-01"
      taken={['Food']}
      transactions={[]}
      onOpenChange={done}
    />
  )
  await open({ budgets: [budget('2026-12-01', 'Food', 500000)] }, 'budgets', view, 'Save')
  elsewhere('budgets', { amount_paise: 800000 })
  await click('Save')
  await waitFor(() => expect(done).toHaveBeenCalledWith(false))
  expect(row('budgets').amount_paise).toBe(800000)
})
it('the month’s budget saved unchanged keeps the amount set on another device', async () => {
  const done = vi.fn()
  const view = (rows) => <BudgetDialog open month="2026-12-01" currentPaise={rows[0].amount_paise} own onOpenChange={done} />
  await open({ budgets: [budget('2026-12-01', '', 500000)] }, 'budgets', view, 'Save')
  elsewhere('budgets', { amount_paise: 800000 })
  await click('Save')
  await waitFor(() => expect(done).toHaveBeenCalledWith(false))
  expect(row('budgets').amount_paise).toBe(800000)
})
it('the month’s budget, opened again after a change, is compared with what it shows then', async () => {
  const at = (paise, isOpen) => () => <BudgetDialog open={isOpen} month="2026-12-01" currentPaise={paise} own onOpenChange={() => {}} />
  const { rerender } = await open({ budgets: [budget('2026-12-01', '', 700000)] }, null, at(500000, false))
  rerender(at(700000, false))
  rerender(at(700000, true))
  const amount = await screen.findByRole('textbox')
  expect(amount).toHaveValue('7000')
  await userEvent.clear(amount)
  await userEvent.type(amount, '5000')
  await click('Save')
  await waitFor(() => expect(row('budgets').amount_paise).toBe(500000))
})
it('the usual budget, saved as it is, is set for this month', async () => {
  await open({ budgets: [] }, null, () => <BudgetDialog open month="2026-12-01" currentPaise={3000000} onOpenChange={() => {}} />, 'Save')
  await click('Save')
  await waitFor(() => expect(server.rows.budgets).toHaveLength(1))
  expect(row('budgets')).toMatchObject({ month: '2026-12-01', category: '', amount_paise: 3000000 })
})
it('money for a savings goal is added once, also when the answer got lost and it is added again', async () => {
  const goal = { name: 'Bike', target_paise: 5000000, saved_paise: 100000 }
  await open({ savings_goals: [goal] }, 'savings_goals', () => <SavingsGoals money={(p) => `₹${p / 100}`} />, 'Actions for Bike')
  await click('Actions for Bike')
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Add funds' }))
  await type('Amount', '500')
  loseAnswer()
  await click('Add')
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  // It cannot be looked for yet: nothing more is added, and the amount stays in the form.
  const list = vi.spyOn(db, 'list').mockRejectedValue(new AppError('No connection', { isNetwork: true }))
  await click('Add')
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
  expect(screen.getByLabelText('Amount')).toHaveValue('500')
  list.mockRestore()
  await click('Add')
  await waitFor(() => expect(screen.queryByLabelText('Amount')).toBeNull())
  expect(row('savings_goals').saved_paise).toBe(150000)
  expect(screen.getByText(/₹1500/)).toBeInTheDocument()
  expect(server.sent.filter(([what]) => what === 'add_savings')).toHaveLength(1)
})
