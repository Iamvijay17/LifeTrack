// The phone's Finance with the real store: what has been entered is not lost to midnight, another device or a forgotten button. (The kit is savesKit.tsx.)
import { fireEvent, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), setParams: jest.fn() }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))

import { addedElsewhere, elsewhere, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, heard, open, row, tap, type, value } from './savesKit'
import Finance from '../app/(app)/(tabs)/finance'
import { CategoryBudgets } from '../src/features/finance/CategoryBudgets'
import { RecurringRuleForm, TransactionForm } from '../src/features/finance/forms'

afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation
const TOMORROW = '2026-12-25'
const none = () => {}
const money = (p: number) => `₹${p / 100}`
const budget = (month: string, category: string, amount_paise: number) => ({ month, category, amount_paise })

describe('a new category that was typed is saved, also without its own Add button', () => {
  const typeCategory = async () => { await tap('+ Add new category'); await type('New category', 'Gifts') }
  it('with a transaction', async () => {
    await open({}, null, () => <TransactionForm visible txn={null} defaultType="expense" today={TODAY} onClose={none} />, /^Amount/)
    await type(/^Amount/, '250')
    await typeCategory()
    await fireEvent.press(screen.getAllByRole('button', { name: 'Add' }).at(-1)!)
    await waitFor(() => expect(server.rows.transactions).toHaveLength(1))
    expect(row('transactions')).toMatchObject({ category: 'Gifts', amount_paise: 25000 })
  })
  it('with a bill', async () => {
    await open({}, null, () => <RecurringRuleForm bill visible rule={null} today={TODAY} onClose={none} />, /^Amount/)
    await type(/^Amount/, '250')
    await typeCategory()
    await tap('Add bill')
    await waitFor(() => expect(server.rows.recurring_rules).toHaveLength(1))
    expect(row('recurring_rules')).toMatchObject({ category: 'Gifts', amount_paise: 25000 })
  })
  it('cleared again, it is the one chosen before', async () => {
    await open({}, null, () => <TransactionForm visible txn={null} defaultType="expense" today={TODAY} onClose={none} />, /^Amount/)
    await type(/^Amount/, '250')
    await fireEvent.press(screen.getByText('Travel'))
    await typeCategory()
    await type('New category', ' ')
    await fireEvent.press(screen.getAllByRole('button', { name: 'Add' }).at(-1)!)
    await waitFor(() => expect(server.rows.transactions).toHaveLength(1))
    expect(row('transactions').category).toBe('Travel')
  })
})

describe('midnight, while a form is open', () => {
  it('a transaction keeps what was typed', async () => {
    const at = (today: string) => () => <TransactionForm visible txn={null} defaultType="expense" today={today} onClose={none} />
    const { rerender } = await open({}, null, at(TODAY), /^Amount/)
    await type(/^Amount/, '250')
    await rerender(at(TOMORROW))
    expect(value(/^Amount/)).toBe('250')
  })
  it('a bill or a rule keeps what was typed', async () => {
    const at = (today: string) => () => <RecurringRuleForm bill visible rule={null} today={today} onClose={none} />
    const { rerender } = await open({}, null, at(TODAY), /^Amount/)
    await type(/^Amount/, '250')
    await rerender(at(TOMORROW))
    expect(value(/^Amount/)).toBe('250')
  })
})

describe('the budget of the whole month', () => {
  const FIELD = 'Monthly expense budget'
  const edit = async (tables: Record<string, object[]>) => {
    await open(tables, null, () => <Finance />)
    await fireEvent.press(await screen.findByLabelText('Edit monthly budget'))
  }
  it('an amount being typed stays when another device changes it', async () => {
    await edit({ budgets: [budget('2026-12-01', '', 500000)] })
    await type(FIELD, '7000')
    await elsewhere('budgets', { amount_paise: 800000 })
    await heard('budgets')
    expect(value(FIELD)).toBe('7000')
  })
  it('saved unchanged, it keeps the amount set on another device', async () => {
    await edit({ budgets: [budget('2026-12-01', '', 500000)] })
    await elsewhere('budgets', { amount_paise: 800000 })
    await tap('Save budget')
    await waitFor(() => expect(value(FIELD)).toBeUndefined())
    expect(row('budgets').amount_paise).toBe(800000)
  })
  it('the usual budget, saved as it is, is set for this month', async () => {
    await edit({ user_settings: [{ monthly_budget_paise: 3000000 }], budgets: [] })
    expect(value(FIELD)).toBe('30000')
    await tap('Save budget')
    await waitFor(() => expect(server.rows.budgets).toHaveLength(1))
    expect(row('budgets')).toMatchObject({ month: '2026-12-01', category: '', amount_paise: 3000000 })
  })
})

describe('category budgets', () => {
  const view = (rows: any[]) => <CategoryBudgets budgets={rows} transactions={[]} month="2026-12-01" money={money} />
  const edit = async () => {
    await tap('Options for Food budget')
    await tap('Edit')
    await screen.findByLabelText('Monthly budget')
  }
  it('copying last month’s keeps the one another device has set meanwhile', async () => {
    await open({ budgets: [budget('2026-11-01', 'Food', 500000), budget('2026-11-01', 'Travel', 200000)] }, 'budgets', view, /Copy last month/)
    await addedElsewhere('budgets', budget('2026-12-01', 'Food', 800000))
    await tap(/Copy last month/)
    const now = (category: string) => server.rows.budgets.find((b: any) => b.month === '2026-12-01' && b.category === category)?.amount_paise
    await waitFor(() => expect(now('Travel')).toBe(200000))
    expect(now('Food')).toBe(800000)
    await screen.findByText(/of ₹8000/)
  })
  it('an amount being typed stays when another device changes the budget', async () => {
    await open({ budgets: [budget('2026-12-01', 'Food', 500000)] }, 'budgets', (rows) => view(rows), 'Options for Food budget')
    await edit()
    await type('Monthly budget', '7000')
    await elsewhere('budgets', { amount_paise: 800000 })
    await heard('budgets')
    expect(value('Monthly budget')).toBe('7000')
  })
  it('one saved unchanged keeps the amount set on another device', async () => {
    await open({ budgets: [budget('2026-12-01', 'Food', 500000)] }, 'budgets', view, 'Options for Food budget')
    await edit()
    await elsewhere('budgets', { amount_paise: 800000 })
    await tap('Save budget')
    await waitFor(() => expect(value('Monthly budget')).toBeUndefined())
    expect(row('budgets').amount_paise).toBe(800000)
  })
})
