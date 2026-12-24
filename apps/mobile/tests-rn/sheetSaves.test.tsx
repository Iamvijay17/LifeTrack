// A form in a sheet that is closed while its save is still on its way, and opened again for the next record: when that save ends, the sheet stays open with
// what has been typed by then. Every form of Finance, Food & Nutrition, Job Switch and Sleep & Health, with the real store. (The kit is savesKit.tsx.)
import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { foodLogDraftToForm } from '@lifetrack/schemas'
import { TODAY, endClean, open, press, slow, tap, type, value } from './savesKit'
import { api } from '../src/data/client'
import { AmountSheet, RecurringRuleForm, SavingsGoalForm, TransactionForm } from '../src/features/finance/forms'
import { BodyCard } from '../src/features/health/BodyCard'
import { SleepTab } from '../src/features/health/SleepTab'
import { WaterTab } from '../src/features/health/WaterTab'
import { ApplicationForm, InterviewForm } from '../src/features/jobs/forms'
import { EntryForm } from '../src/features/nutrition/EntryForm'
import { FoodForm } from '../src/features/nutrition/FoodForm'
import { GoalsForm } from '../src/features/nutrition/GoalsForm'
import { Button } from '../src/ui'

afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation

type Sheet = { visible: boolean; onClose: () => void }
/** The screen behind a form: a button opens it. */
function Behind({ form }: { form: (sheet: Sheet) => React.ReactElement }) {
  const [visible, setVisible] = useState(false)
  return <><Button title="Open" onPress={() => setVisible(true)} />{form({ visible, onClose: () => setVisible(false) })}</>
}
const behind = (form: (sheet: Sheet) => React.ReactElement) => () => <Behind form={form} />
const food = foodLogDraftToForm({ name: '', category: 'Other', meal_type: 'lunch', log_date: TODAY, log_time: '', quantity: 1, serving_label: '1 serving', per: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 }, notes: '' } as any)
const nap = (o: object) => ({ log_date: TODAY, kind: 'nap', start_time: '13:00:00', end_time: '13:30:00', duration_minutes: 30, notes: '', ...o })
const drink = (amount_ml: number, log_time: string) => ({ log_date: TODAY, amount_ml, log_time })
const app = { company: 'Acme', job_title: 'Dev', status: 'applied', applied_date: TODAY, prep_checklist: [] }

/** What it is, the screen, its Save button, what to type (the first field is the one looked at in the end), the buttons that open it, what is stored. */
const FORMS: [string, () => React.ReactElement, string, [string | RegExp, string][], [string, string]?, Record<string, object[]>?][] = [
  ['a transaction', behind((s) => <TransactionForm {...s} txn={null} defaultType="expense" today={TODAY} />), 'Add', [[/^Amount/, '250']]],
  ['a bill', behind((s) => <RecurringRuleForm {...s} bill rule={null} today={TODAY} />), 'Add bill', [[/^Amount/, '250']]],
  ['a savings goal', behind((s) => <SavingsGoalForm {...s} goal={null} />), 'Create goal', [['What are you saving for?', 'Bike'], ['Target amount', '50000']]],
  ['a budget', behind((s) => <AmountSheet {...s} title="Budget" label="Budget" submitLabel="Save budget" errorText="No." onSubmit={(p) => api.setMonthBudget('2026-12-01', p)} />), 'Save budget', [['Budget', '9000']]],
  ['a food entry', behind((s) => <EntryForm {...s} entry={null} values={food} title="Add food entry" categories={[]} />), 'Add entry', [['Food', 'Soup'], ['Calories', '90']]],
  ['a food of your own', behind((s) => <FoodForm {...s} food={null} catalog={[]} categories={[]} />), 'Save food', [['Name', 'My soup'], ['One serving is', '1 bowl'], ['Calories', '90']]],
  ['targets', behind((s) => <GoalsForm {...s} settingsRow={null} />), 'Save targets', [['Calories (kcal)', '1800']]],
  ['an application', behind((s) => <ApplicationForm {...s} app={null} defaultStatus="interested" today={TODAY} />), 'Add application', [['Company', 'Acme'], ['Job title', 'Dev']]],
  ['an interview', behind((s) => <InterviewForm {...s} event={null} applicationId="job_applications-1" apps={[]} tz="Asia/Kolkata" today={TODAY} />), 'Schedule', [['Round', 'HR']], undefined, { job_applications: [app] }],
  ['a nap', () => <SleepTab logs={[]} today={TODAY} goalMinutes={480} />, 'Save', [['Notes', 'On the train']], ['Edit Afternoon nap on 24 Dec', 'Edit Afternoon nap on 23 Dec'], { sleep_sessions: [nap({}), nap({ log_date: '2026-12-23' })] }],
  ['a drink', () => <WaterTab logs={[]} today={TODAY} goalMl={3000} />, 'Save', [['Amount (ml)', '300']], ['Edit 250 ml', 'Edit 500 ml'], { water_logs: [drink(250, '08:00:00'), drink(500, '10:00:00')] }],
  ['the target weight', () => <BodyCard logs={[]} latestKg={70} today={TODAY} />, 'Save', [['Target weight (kg)', '65']], ['Set height and target', 'Set height and target'], { user_settings: [{}] }],
]

describe.each(FORMS)('%s', (_what, view, save, fields, [first, next] = ['Open', 'Open'], tables = {}) => {
  const field = fields[0]![0]
  const saveIt = async () => {
    await open(tables, null, view)
    await waitFor(() => screen.getByRole('button', { name: first }))
    await tap(first)
    for (const [label, text] of fields) await type(label, text)
    const go = slow()
    await press(save)
    expect(screen.getByRole('button', { name: save, busy: true })).toBeTruthy()
    return go
  }
  const saved = () => waitFor(() => expect(screen.queryByRole('button', { name: save, busy: true })).toBeNull())
  it('closes once it is saved', async () => {
    const go = await saveIt()
    await go()
    await waitFor(() => expect(value(field)).toBeUndefined())
  })
  it('opened again meanwhile, it stays open with what is typed', async () => {
    const go = await saveIt()
    await tap('Close')
    await tap(next)
    await type(field, '77')
    await go()
    await saved()
    expect(value(field)).toBe('77')
  })
})
