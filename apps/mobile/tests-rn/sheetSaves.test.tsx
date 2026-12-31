// Every form in a sheet, with the real store. (The kit is savesKit.tsx.)
//  · Closed while its save is still on its way, and opened again for the next record: when that save ends, the sheet stays open with what has been typed by then.
//  · A new record saved again, because the answer to the first save got lost: it is there once.
//  · Open at midnight: what has been typed stays.
//  · Left by Back or a tap beside it: it asks first when something was typed, and does nothing while a save is on its way.
import { useMemo, useState } from 'react'
import { Alert } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ granted: false }) }))

import { calendarPrefs } from '@lifetrack/core/calendarView'
import { foodLogDraftToForm } from '@lifetrack/schemas'
import { loseAnswer, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, YESTERDAY, endClean, open, press, slow, tap, type, value } from './savesKit'
import { api } from '../src/data/client'
import { ItemForm } from '../src/features/calendar/ItemForm'
import { AmountSheet, RecurringRuleForm, SavingsGoalForm, TransactionForm } from '../src/features/finance/forms'
import { ExerciseForm, MeasurementForm, RoutineForm, WorkoutForm } from '../src/features/fitness/forms'
import { GoalForm } from '../src/features/goals/GoalForm'
import { HabitForm } from '../src/features/habits/HabitForm'
import { BodyCard } from '../src/features/health/BodyCard'
import { SleepTab } from '../src/features/health/SleepTab'
import { WaterTab } from '../src/features/health/WaterTab'
import { ApplicationForm, InterviewForm } from '../src/features/jobs/forms'
import { LearningGoalForm, SessionForm, TopicForm } from '../src/features/learning/forms'
import { NoteForm } from '../src/features/notes/NoteForm'
import { EntryForm } from '../src/features/nutrition/EntryForm'
import { FoodForm } from '../src/features/nutrition/FoodForm'
import { GoalsForm } from '../src/features/nutrition/GoalsForm'
import { TaskForm } from '../src/features/planner/TaskForm'
import { ReminderForm } from '../src/features/reminders/ReminderForm'
import { EntrySheet } from '../src/features/time/EntrySheet'
import { Button } from '../src/ui'

afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation

type Sheet = { visible: boolean; onClose: () => void }
type Form = (sheet: Sheet, today: string) => React.ReactElement
const TOMORROW = '2026-12-25'
/** The screen behind a form: a button opens it, and another one lets the day end. */
function Behind({ form }: { form: Form }) {
  const [visible, setVisible] = useState(false)
  const [today, setToday] = useState(TODAY)
  return <><Button title="Open" onPress={() => setVisible(true)} /><Button title="Midnight" onPress={() => setToday(TOMORROW)} />{form({ visible, onClose: () => setVisible(false) }, today)}</>
}
const behind = (form: Form) => () => <Behind form={form} />
const PREFS = calendarPrefs({ timezone: 'Asia/Kolkata', week_starts_on: 1 } as any)
/** The calendar's form is opened by what it is given. */
function NewEvent({ visible, today, onClose }: Sheet & { today: string }) {
  const state = useMemo(() => (visible ? { date: TODAY } : null), [visible])
  return <ItemForm state={state} prefs={PREFS} today={today} onClose={onClose} />
}
const food = foodLogDraftToForm({ name: '', category: 'Other', meal_type: 'lunch', log_date: TODAY, log_time: '', quantity: 1, serving_label: '1 serving', per: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 }, notes: '' } as any)
const nap = (o: object) => ({ log_date: TODAY, kind: 'nap', start_time: '13:00:00', end_time: '13:30:00', duration_minutes: 30, notes: '', ...o })
const drink = (amount_ml: number, log_time: string) => ({ log_date: TODAY, amount_ml, log_time })
const app = { company: 'Acme', job_title: 'Dev', status: 'applied', applied_date: TODAY, prep_checklist: [] }

/** Types into every field with that name: a routine has one, and so has each of its exercises. */
const fillIn = async (fields: [string | RegExp, string][]) => {
  for (const [label, text] of fields) for (let i = 0; i < screen.getAllByLabelText(label).length; i++) await fireEvent.changeText(screen.getAllByLabelText(label)[i]!, text)
}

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
  ['a goal', behind((s, today) => <GoalForm {...s} goal={null} today={today} />), 'Create goal', [['Goal', 'Run 10 km']]],
  ['a habit', behind((s, today) => <HabitForm {...s} habit={null} today={today} />), 'Create habit', [['Name', 'Read']]],
  ['a reminder', behind((s, today) => <ReminderForm {...s} reminder={null} today={today} />), 'Set reminder', [['Remind me to', 'Pay rent']]],
  ['a study session', behind((s, today) => <SessionForm {...s} session={null} goals={[]} topics={[]} today={today} />), 'Log session', [['Minutes', '30']]],
  ['a learning goal', behind((s) => <LearningGoalForm {...s} goal={null} topics={[]} />), 'Create goal', [['Goal', 'React']]],
  ['a topic', behind((s, today) => <TopicForm {...s} topic={null} groups={['Frontend']} today={today} />), 'Save topic', [['Topic', 'Hooks']]],
  ['a note', behind((s) => <NoteForm {...s} note={null} goals={[]} tasks={[]} categories={[]} />), 'Save note', [['Title', 'Idea']]],
  ['a task', behind((s, today) => <TaskForm {...s} task={null} defaultDate={today} />), 'Add task', [['Title', 'Milk']]],
  ['an event', behind((s, today) => <NewEvent {...s} today={today} />), 'Add event', [['Title', 'Dinner']]],
  ['a block of time', behind((s) => <EntrySheet {...s} entry={null} range={null} date={YESTERDAY} options={[{ value: 'work', label: 'Work' }]} tz="Asia/Kolkata" />), 'Log time', [['Note (optional)', 'Standup']]],
  ['an exercise', behind((s) => <ExerciseForm {...s} />), 'Add exercise', [['Name', 'Squat']]],
  ['a routine', behind((s) => <RoutineForm {...s} routine={null} library={[]} />), 'Create routine', [['Notes', 'Slow'], ['Name', 'Push day']]],
  ['a workout', behind((s, today) => <WorkoutForm {...s} workout={null} sets={[]} routines={[]} library={[]} date={today} routineId={null} />), 'Log workout', [['Name', 'Legs']]],
  ['measurements', behind((s, today) => <MeasurementForm {...s} today={today} />), 'Save', [['Waist (cm)', '80']]],
  ['the target weight', () => <BodyCard logs={[]} latestKg={70} today={TODAY} />, 'Save', [['Target weight (kg)', '65']], ['Set height and target', 'Set height and target'], { user_settings: [{}] }],
]

describe.each(FORMS)('%s', (_what, view, save, fields, [first, next] = ['Open', 'Open'], tables = {}) => {
  const field = fields[0]![0]
  const saveIt = async () => {
    await open(tables, null, view)
    await waitFor(() => screen.getByRole('button', { name: first }))
    await tap(first)
    await fillIn(fields)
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

describe('Back, or a tap beside the sheet', () => {
  it.each(FORMS.map(([what]) => what))('%s: closes an untouched form, asks before what was typed is lost, and waits for a save', async (what) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    const [, view, save, fields, [first] = ['Open'], tables = {}] = FORMS.find(([name]) => name === what)!
    const field = fields[0]![0]
    const beside = () => fireEvent.press(screen.getAllByLabelText('Close')[0]!)
    const answer = (label: string) => act(async () => { alert.mock.lastCall![2]!.find((b) => b.text === label)!.onPress!() })
    await open(tables, null, view)
    await waitFor(() => screen.getByRole('button', { name: first }))
    await tap(first)
    await beside()
    expect([alert.mock.calls.length, value(field)]).toEqual([0, undefined])
    await tap(first)
    await fillIn(fields)
    await beside()
    expect(alert.mock.lastCall![0]).toBe('Discard your changes?')
    await answer('Keep editing')
    expect(value(field)).toBe(fields[0]![1])
    const go = slow()
    await press(save)
    await beside()
    expect([alert.mock.calls.length, value(field)]).toEqual([1, fields[0]![1]])
    await go()
    await waitFor(() => expect(value(field)).toBeUndefined())
    alert.mockRestore()
  })
  it('Discard closes it, and Cancel never asks', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons!.find((b) => b.text === 'Discard')!.onPress!() })
    await open({}, null, behind((s, today) => <TaskForm {...s} task={null} defaultDate={today} />))
    await tap('Open')
    await type('Title', 'Milk')
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!)
    await waitFor(() => expect(value('Title')).toBeUndefined())
    await tap('Open')
    await type('Title', 'Milk')
    await tap('Close')
    expect([alert.mock.calls.length, value('Title')]).toEqual([1, undefined])
    alert.mockRestore()
  })
})

/** Forms that are given today's date. */
const DATED = ['a transaction', 'a bill', 'an application', 'an interview', 'a goal', 'a habit', 'a reminder', 'a study session', 'a topic', 'a task', 'an event', 'a workout', 'measurements']
describe('the day ends while a form is open', () => {
  it.each(DATED)('%s: what is typed stays', async (what) => {
    const [, view, , fields, , tables = {}] = FORMS.find(([name]) => name === what)!
    await open(tables, null, view)
    await tap('Open')
    await fillIn(fields)
    await tap('Midnight')
    expect(fields.map(([label]) => value(label))).toEqual(fields.map(([, text]) => text))
  })
})

/** The forms that add a record: its table, and what the first field is stored as once '260' is typed. */
const ADDS: [string, string, string, unknown][] = [
  ['a transaction', 'transactions', 'amount_paise', 26000],
  ['a bill', 'recurring_rules', 'amount_paise', 26000],
  ['a savings goal', 'savings_goals', 'name', '260'],
  ['a food entry', 'food_logs', 'name', '260'],
  ['a food of your own', 'foods', 'name', '260'],
  ['an application', 'job_applications', 'company', '260'],
  ['an interview', 'interview_events', 'round_name', '260'],
  ['a goal', 'goals', 'title', '260'],
  ['a habit', 'habits', 'name', '260'],
  ['a reminder', 'reminders', 'title', '260'],
  ['a study session', 'study_sessions', 'duration_seconds', 15600],
  ['a learning goal', 'goals', 'title', '260'],
  ['a topic', 'learning_topics', 'name', '260'],
  ['a note', 'notes', 'title', '260'],
  ['a task', 'tasks', 'title', '260'],
  ['an event', 'calendar_events', 'title', '260'],
  ['an exercise', 'exercises', 'name', '260'],
  ['a routine', 'routines', 'notes', '260'],
  ['a workout', 'workouts', 'name', '260'],
]
describe('a new record whose answer got lost, saved again', () => {
  let alert: jest.SpyInstance
  beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}) })
  afterEach(() => alert.mockRestore())
  const toldItFailed = () => waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(/reach the server/)))
  it.each(ADDS)('%s is there once, as it was saved last', async (what, table, column, stored) => {
    const [, view, save, fields, , tables = {}] = FORMS.find(([name]) => name === what)!
    await open(tables, null, view)
    await tap('Open')
    await fillIn(fields)
    loseAnswer()
    await tap(save)
    await toldItFailed()
    expect(server.rows[table]).toHaveLength(1) // it did arrive
    await type(fields[0]![0], '260')
    await tap(save)
    await waitFor(() => expect(value(fields[0]![0])).toBeUndefined())
    expect(server.rows[table]!.map((r) => r[column])).toEqual([stored])
    await tap('Open')
    await fillIn(fields)
    await tap(save)
    await waitFor(() => expect(server.rows[table]).toHaveLength(2)) // the next one is another record
  })
  it.each([
    ['a topic', 'learning_topics', { group_name: 'Frontend', name: 'Hooks' }],
    ['an exercise', 'exercises', { name: 'Squat' }],
  ])('%s with the name of another one is refused: it says so, the form stays, and the other one is as it was', async (what, table, other) => {
    const [, view, save, fields] = FORMS.find(([name]) => name === what)!
    await open({ [table]: [other] }, null, view)
    const before = structuredClone(server.rows[table])
    await tap('Open')
    await fillIn(fields)
    await tap(save)
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', 'That record already exists.'))
    expect(value(fields[0]![0])).toBe(fields[0]![1])
    expect(server.rows[table]).toEqual(before)
  })
  it('a task from the calendar is there once, as it was saved last', async () => {
    await open({}, null, behind((s, today) => <NewEvent {...s} today={today} />))
    await tap('Open')
    await fireEvent.press(screen.getByRole('tab', { name: 'Task' }))
    await type('Title', 'Milk')
    loseAnswer()
    await tap('Add task')
    await toldItFailed()
    expect(server.rows.tasks).toHaveLength(1) // it did arrive
    await type('Title', 'Oat milk')
    await tap('Add task')
    await waitFor(() => expect(value('Title')).toBeUndefined())
    expect(server.rows.tasks!.map((t) => t.title)).toEqual(['Oat milk'])
  })
  it('a nap is there once, as it was saved last', async () => {
    await open({}, null, () => <SleepTab logs={[]} today={TODAY} goalMinutes={480} />)
    await tap('Add sleep')
    for (const [time, hour] of [['Fell asleep: not set', '1 PM'], ['Woke up: not set', '2 PM']] as const) { await tap(time); await tap(hour); await tap('Done') }
    loseAnswer()
    await tap('Save')
    await toldItFailed()
    expect(server.rows.sleep_sessions).toHaveLength(1) // it did arrive
    await type('Notes', 'On the train')
    await tap('Save')
    await waitFor(() => expect(value('Notes')).toBeUndefined())
    expect(server.rows.sleep_sessions!.map((s) => [s.start_time, s.notes])).toEqual([['13:00', 'On the train']])
  })
})
