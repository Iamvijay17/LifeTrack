// Saves that are not (only) a module's own form: Home's quick actions, the sheet that asks for missing details, the quick-log reminders, a reminder that is
// due at once, a goal's milestones, the calendar's details and a refused block of time. With the real store: a slow save leaves what is typed next alone,
// and after a lost answer a record is there once. (The kit is savesKit.tsx.)
import { useState } from 'react'
import { Alert } from 'react-native'
import { act, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ granted: false }) }))
const mockPush = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, setParams: jest.fn() }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('../src/features/quicklog/index', () => ({ ensureNotificationPermission: jest.fn(), quickLogs: {} }))
const mockUser = { id: 'u1', user_metadata: { display_name: 'Ann' } }
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: mockUser } }) }))

import { buildCalendarItems } from '@lifetrack/core/calendar'
import { calendarPrefs } from '@lifetrack/core/calendarView'
import { defaultQuickLog } from '@lifetrack/core/quickLog'
import { loseAnswer, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, YESTERDAY, endClean, open, press, slow, tap, type, value } from './savesKit'
import Goals from '../app/(app)/module/goals'
import { ItemDetails } from '../src/features/calendar/ItemDetails'
import { QuickActionsProvider, useQuick } from '../src/features/quick/QuickActions'
import { QuickLogCard } from '../src/features/quicklog/QuickLogCard'
import { ReminderForm } from '../src/features/reminders/ReminderForm'
import { MissingInfoSheet } from '../src/features/smart/MissingInfoSheet'
import { closeSmartModal, openSmartModal } from '../src/features/smart/state'
import { EntrySheet } from '../src/features/time/EntrySheet'
import { Button } from '../src/ui'

const TZ = 'Asia/Kolkata'
const none = () => {}
beforeEach(() => { jest.spyOn(Alert, 'alert').mockImplementation(() => {}) })
afterEach(async () => { await endClean(); jest.restoreAllMocks(); mockPush.mockClear() })
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation

/** Taps a button once it is there: the screen is still loading. */
const tapFirst = async (name: string | RegExp) => { await waitFor(() => screen.getByRole('button', { name })); await tap(name) }
/** Lets everything that follows from an answer happen. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })
const toldItFailed = (why: RegExp) => waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(why)))
/** Presses the last button of the question that was asked last: the one that says yes. */
const sayYes = () => act(async () => { jest.mocked(Alert.alert).mock.lastCall![2]!.at(-1)!.onPress!() })

describe('Home', () => {
  function Home() {
    const quick = useQuick()
    return <>{(['task', 'study', 'expense'] as const).map((kind) => <Button key={kind} title={`Quick ${kind}`} onPress={() => quick.open(kind)} />)}</>
  }
  const start = () => open({ study_sessions: [] }, 'study_sessions', () => <QuickActionsProvider><Home /></QuickActionsProvider>)
  /** The timer can be started once it is known whether one is running already. */
  const ready = (button: string) => waitFor(() => expect(screen.getByRole('button', { name: button, busy: false })).toBeTruthy())
  it.each([
    ['the task added before it has been saved', 'task', 'Add task', 'tasks'],
    ['the study timer started before it is running', 'study', 'Start timer', 'study_sessions'],
  ] as const)('an expense being typed stays when %s', async (_what, kind, save, table) => {
    await start()
    await tapFirst(`Quick ${kind}`)
    if (kind === 'task') await type('Title', 'Milk')
    await ready(save)
    const go = slow()
    await press(save)
    await tap('Close')
    await tap('Quick expense')
    await type(/^Amount/, '250')
    await go()
    await waitFor(() => expect(server.rows[table]).toHaveLength(1))
    await settle()
    expect(value(/^Amount/)).toBe('250')
    expect(mockPush).not.toHaveBeenCalled()
  })
  it('a study timer that has started is shown', async () => {
    await start()
    await tapFirst('Quick study')
    await ready('Start timer')
    await tap('Start timer')
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/module/learning'))
    expect(screen.queryByRole('button', { name: 'Start timer' })).toBeNull()
  })
})

describe('a missing detail', () => {
  const ask = (section: string) => act(async () => openSmartModal({ modal: 'missing-info', section }))
  const start = () => open({ user_settings: [{}], goals: [], health_logs: [] }, 'user_settings', () => <MissingInfoSheet />)
  afterEach(() => act(async () => closeSmartModal()))
  it('the goal whose answer got lost, saved again, is there once', async () => {
    await start()
    await ask('career')
    await waitFor(() => screen.getByLabelText('Your career goal'))
    await type('Your career goal', 'Lead')
    loseAnswer()
    await tap('Save')
    await toldItFailed(/reach the server/)
    expect(server.rows.goals).toHaveLength(1) // it did arrive
    await type('Your career goal', 'Team lead')
    await tap('Save')
    await waitFor(() => expect(value('Your career goal')).toBeUndefined())
    expect(server.rows.goals!.map((g) => g.title)).toEqual(['Team lead'])
  })
  it('one being typed stays when the one before it has been saved', async () => {
    await start()
    await ask('career')
    await waitFor(() => screen.getByLabelText('Your career goal'))
    await type('Your career goal', 'Lead')
    const go = slow()
    await press('Save')
    await tap('Close')
    await ask('finance')
    await waitFor(() => screen.getByLabelText(/^Monthly budget/))
    await type(/^Monthly budget/, '30000')
    await go()
    await waitFor(() => expect(server.rows.goals).toHaveLength(1))
    await settle()
    expect(value(/^Monthly budget/)).toBe('30000')
  })
})

it('a quick-log reminder being edited stays when the one before it has been saved', async () => {
  const quick_logs = [{ ...defaultQuickLog('water', 'wtr001'), question: 'Water?' }, { ...defaultQuickLog('mood', 'mod001'), question: 'Mood?' }]
  await open({ user_settings: [{ habit_prefs: { quick_logs } }] }, 'user_settings', () => <QuickLogCard />)
  await tapFirst('Edit Water?')
  await type('Question', 'Thirsty?')
  const go = slow()
  await press('Save')
  await tap('Close')
  await tap('Edit Mood?')
  await type('Question', 'Happy?')
  await go()
  await waitFor(() => expect(server.rows.user_settings![0].habit_prefs.quick_logs[0].question).toBe('Thirsty?'))
  await settle()
  expect(value('Question')).toBe('Happy?')
})

it('the next reminder is saved also while the last one, due at once, is still being announced', async () => {
  function Reminders() {
    const [visible, setVisible] = useState(false)
    return <><Button title="Open" onPress={() => setVisible(true)} /><ReminderForm visible={visible} reminder={null} today="2026-01-01" onClose={() => setVisible(false)} /></>
  }
  await open({ user_settings: [{}] }, 'user_settings', () => <Reminders />)
  const add = async (title: string) => { await tapFirst('Open'); await type('Remind me to', title); await press('Set reminder') }
  let go = async () => {}
  server.during = () => { server.during = () => { go = slow() } } // the second write is the announcement, and that one is slow
  await add('Pay rent')
  await waitFor(() => expect(value('Remind me to')).toBeUndefined())
  await waitFor(() => expect(server.sent.map(([table]) => table)).toEqual(['reminders', 'notifications']))
  server.writes = null // the next ones are not
  await add('Call home')
  await waitFor(() => expect(server.rows.reminders!.map((r) => r.title)).toEqual(['Pay rent', 'Call home']))
  await go()
  await settle()
})

describe('a milestone', () => {
  const FIELD = 'New milestone'
  const start = async () => {
    await open({ goals: [{ title: 'Run 10 km', status: 'active', period: 'monthly', category: 'Health' }], milestones: [] }, 'goals', () => <Goals />)
    await tapFirst(/^Milestones/)
  }
  const titles = () => server.rows.milestones!.map((m) => m.title)
  it('whose answer got lost, added again, is there once, as it was saved last', async () => {
    await start()
    await type(FIELD, 'Buy shoes')
    loseAnswer()
    await tap('Add milestone')
    await toldItFailed(/reach the server/)
    expect(titles()).toEqual(['Buy shoes']) // it did arrive
    await type(FIELD, 'Buy good shoes')
    await tap('Add milestone')
    await waitFor(() => expect(value(FIELD)).toBe(''))
    expect(titles()).toEqual(['Buy good shoes'])
    await type(FIELD, 'Run 5 km')
    await tap('Add milestone')
    await waitFor(() => expect(titles()).toEqual(['Buy good shoes', 'Run 5 km']))
  })
  it('typed while the last one is being saved stays, and is another one', async () => {
    await start()
    await type(FIELD, 'Buy shoes')
    const go = slow()
    await press('Add milestone')
    await type(FIELD, 'Run 5 km')
    await go()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add milestone', busy: true })).toBeNull())
    expect(value(FIELD)).toBe('Run 5 km')
    await tap('Add milestone')
    await waitFor(() => expect(titles()).toEqual(['Buy shoes', 'Run 5 km']))
  })
})

describe('the details of a task in the calendar', () => {
  function Details({ tasks }: { tasks: any[] }) {
    const [item, setItem] = useState<any>(null)
    const items = buildCalendarItems({ tasks } as any, { from: TODAY, to: TODAY, tz: TZ, today: TODAY, nowMs: Date.now() })
    return <>{items.map((i: any) => <Button key={i.key} title={`See ${i.title}`} onPress={() => setItem(i)} />)}<ItemDetails item={item} prefs={calendarPrefs({ timezone: TZ, week_starts_on: 1 } as any)} today={TODAY} onClose={() => setItem(null)} onEdit={none} onNavigate={none} /></>
  }
  const start = async () => {
    await open({ tasks: [{ title: 'Pay rent', due_date: TODAY, status: 'pending' }, { title: 'Call home', due_date: TODAY, status: 'pending', notes: 'After six' }] }, 'tasks', (tasks) => <Details tasks={tasks} />)
    await tapFirst('See Pay rent')
  }
  it.each(['Mark as done', 'Delete'])('%s: the next one that was opened meanwhile stays open', async (what) => {
    await start()
    const go = slow()
    await press(what)
    if (what === 'Delete') await sayYes()
    await waitFor(() => expect(server.sent).toHaveLength(1))
    await tap('Close')
    await tap('See Call home')
    await go()
    await waitFor(() => expect(what === 'Delete' ? server.rows.tasks!.length === 1 : server.rows.tasks![0].status === 'done').toBe(true))
    await settle()
    expect(screen.getByText('After six')).toBeTruthy()
  })
  it.each(['Mark as done', 'Delete'])('%s: they close once it is done', async (what) => {
    await start()
    await press(what)
    if (what === 'Delete') await sayYes()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull())
  })
})

it('a block of time that is refused after its sheet was closed is not lost without a word', async () => {
  const at = (time: string) => `${YESTERDAY}T${time}:00+05:30`
  function Time() {
    const [visible, setVisible] = useState(false)
    return <><Button title="Open" onPress={() => setVisible(true)} /><EntrySheet visible={visible} entry={null} range={null} date={YESTERDAY} options={[{ value: 'work', label: 'Work' }]} tz={TZ} onClose={() => setVisible(false)} /></>
  }
  await open({ time_entries: [{ category: 'work', start_at: at('09:00'), end_at: at('10:00'), note: '' }], time_categories: [] }, null, () => <Time />)
  await tap('Open')
  await type('Note (optional)', 'Standup')
  const go = slow('reads') // the screen has only just been opened: what is there already is still being loaded
  await press('Log time')
  await tap('Close')
  await go()
  await toldItFailed(/already logged as Work/)
  expect(server.rows.time_entries).toHaveLength(1)
})
