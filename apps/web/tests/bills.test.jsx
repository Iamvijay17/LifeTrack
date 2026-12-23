import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const mocks = vi.hoisted(() => ({
  rows: {},
  state: {},
  saveRow: vi.fn(),
  pay: vi.fn(),
  cancel: vi.fn(),
  restart: vi.fn(),
  toggle: vi.fn(),
  confirm: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/hooks/store', () => ({
  remove: vi.fn(),
  useTable: (t) => ({ rows: mocks.rows[t] ?? [], refetch: () => {}, loading: false, error: null, ...mocks.state[t] }),
  useTables: (...tables) => ({
    data: Object.fromEntries(tables.map((t) => [t, mocks.rows[t] ?? []])),
    loading: false,
    error: null,
    refetch: () => {},
  }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-11-11' }))
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ settings: { currency: 'INR' } }) }))
vi.mock('@/services/api', async (orig) => ({
  ...(await orig()),
  saveRow: mocks.saveRow,
  payRecurring: mocks.pay,
  cancelRecurringRule: mocks.cancel,
  restartRecurringRule: mocks.restart,
  toggleRecurringRule: mocks.toggle,
}))
vi.mock('@/components/shared/Confirm', () => ({ useConfirm: () => mocks.confirm }))
vi.mock('sonner', () => ({ toast: mocks.toast }))

import FinancePage from '@/features/finance/FinancePage'
import { ContextMenuProvider } from '@/components/context-menu'

const TODAY = '2026-11-11'
const rule = (o) => ({
  id: 'rent',
  type: 'expense',
  amount_paise: 1500000,
  category: 'Bills',
  payment_method: 'UPI',
  note: 'Rent',
  frequency: 'monthly',
  anchor_day: 14,
  next_date: '2026-11-14',
  end_date: null,
  active: true,
  ...o,
})
const open = (at = '/finance?view=bills') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <ContextMenuProvider>
        <FinancePage />
      </ContextMenuProvider>
    </MemoryRouter>,
  )
const row = (name) => screen.getAllByTestId('bill').find((r) => within(r).queryByText(name))
const choose = async (user, name, item) => {
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }))
  await user.click(await screen.findByRole('menuitem', { name: item }))
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset?.()
  mocks.toast.success.mockReset()
  mocks.state = {}
  mocks.rows = {
    transactions: [],
    budgets: [],
    recurring_rules: [
      rule(),
      rule({
        id: 'tv',
        note: 'Netflix',
        category: 'Subscriptions',
        amount_paise: 1200000,
        frequency: 'yearly',
        next_date: '2027-03-01',
        anchor_day: 1,
      }),
      rule({ id: 'gym', note: 'Gym', active: false }),
      rule({ id: 'old', note: 'Old plan', active: false, end_date: '2026-10-01' }),
      rule({ id: 'pay', note: 'Salary', type: 'income', category: 'Salary' }),
    ],
  }
})

describe('Bills & subscriptions', () => {
  it('lists bills by due date with totals over a month and a year, leaving out income', () => {
    open()
    expect(screen.getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual([
      'Due soon',
      'Later',
      'Paused',
      'Cancelled and ended',
    ])
    expect(row('Rent')).toHaveTextContent('Due in 3 days')
    expect(row('Netflix')).toHaveTextContent('Due 1 Mar 2027')
    expect(row('Netflix')).toHaveTextContent('≈ ₹1,000 a month')
    expect(screen.queryByText('Salary')).toBeNull()
    const cost = screen.getByRole('region', { name: 'What your bills cost' })
    expect(cost).toHaveTextContent('A month₹16,0002 active bills')
    expect(cost).toHaveTextContent('A year₹1,92,000')
    expect(cost).toHaveTextContent('Subscriptions₹1,0001 active')
  })

  it('filters to subscriptions, and a bill added there starts as one', async () => {
    const user = userEvent.setup()
    mocks.saveRow.mockResolvedValue({})
    open()
    await user.click(screen.getByRole('tab', { name: 'Subscriptions' }))
    expect(screen.getAllByTestId('bill')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Add subscription' }))
    const dlg = await screen.findByRole('dialog')
    await user.type(within(dlg).getByLabelText(/Amount/), '149')
    await user.type(within(dlg).getByLabelText('Name'), 'Spotify')
    await user.click(within(dlg).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mocks.saveRow).toHaveBeenCalledWith(
        'recurring_rules',
        null,
        expect.objectContaining({ type: 'expense', category: 'Subscriptions', note: 'Spotify', amount_paise: 14900, next_date: TODAY }),
      ),
    )
  })

  it('marks a bill as paid only after asking, and only near its due date', async () => {
    const user = userEvent.setup()
    open()
    expect(screen.queryByRole('button', { name: 'Mark Netflix as paid' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark Gym as paid' })).toBeNull()
    mocks.confirm.mockResolvedValueOnce(false)
    await user.click(screen.getByRole('button', { name: 'Mark Rent as paid' }))
    expect(mocks.pay).not.toHaveBeenCalled()
    mocks.confirm.mockResolvedValue(true)
    mocks.pay.mockResolvedValueOnce({ posted: true })
    await user.click(screen.getByRole('button', { name: 'Mark Rent as paid' }))
    expect(mocks.confirm.mock.lastCall[0].description).toBe(
      'Adds a ₹15,000 expense dated 11 Nov 2026 for the charge due 14 Nov 2026. The next one is due 14 Dec 2026.',
    )
    expect(mocks.pay).toHaveBeenCalledWith(expect.objectContaining({ id: 'rent' }), TODAY)
    expect(mocks.toast.success).toHaveBeenCalledWith('Payment recorded')
  })

  it('says so when the charge was already recorded elsewhere', async () => {
    const user = userEvent.setup()
    mocks.confirm.mockResolvedValue(true)
    mocks.pay.mockResolvedValue({ posted: false })
    open()
    await user.click(screen.getByRole('button', { name: 'Mark Rent as paid' }))
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('That charge was already recorded, so nothing was added'))
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('pauses, resumes, cancels and restarts', async () => {
    const user = userEvent.setup()
    mocks.confirm.mockResolvedValue(true)
    open()
    await choose(user, 'Rent', 'Pause')
    await choose(user, 'Gym', 'Resume')
    expect(mocks.toggle.mock.calls.map(([r]) => r.id)).toEqual(['rent', 'gym'])
    await choose(user, 'Rent', 'Cancel bill')
    expect(mocks.cancel).toHaveBeenCalledWith(expect.objectContaining({ id: 'rent' }), TODAY)
    await choose(user, 'Old plan', 'Restart')
    expect(mocks.restart).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }), TODAY)
  })

  it('empty, loading and failed states', () => {
    mocks.rows.recurring_rules = []
    const empty = open()
    expect(screen.getByText('No bills yet')).toBeInTheDocument()
    empty.unmount()
    mocks.state.recurring_rules = { loading: true }
    const loading = open()
    expect(screen.queryByText('No bills yet')).toBeNull()
    loading.unmount()
    mocks.state.recurring_rules = { error: 'Network down' }
    open()
    expect(screen.getByRole('alert')).toHaveTextContent('Network down')
  })

  it('is a tab of Finance: the overview opens by default', async () => {
    const user = userEvent.setup()
    open('/finance')
    expect(screen.queryByTestId('bill')).toBeNull()
    await user.click(screen.getByRole('tab', { name: 'Bills & subscriptions' }))
    expect(screen.getAllByTestId('bill')).toHaveLength(4)
  })
})
