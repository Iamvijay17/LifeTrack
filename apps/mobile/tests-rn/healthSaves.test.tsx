// The phone's Sleep & Health with the real store: what has been entered is not lost to a slow connection, another device or another tab, and a save sends
// only what was changed. (That typed text stays when the stored day changes is in healthForms.test.tsx.)
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native'
import { Alert } from 'react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { addedElsewhere, elsewhere, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, heard, open, row, slow, tap, type, value } from './savesKit'
import Health from '../app/(app)/module/health'
import { BodyCard } from '../src/features/health/BodyCard'
import { InsightsTab } from '../src/features/health/InsightsTab'
import { RemindersTab } from '../src/features/health/RemindersTab'
import { WaterSheet } from '../src/features/health/WaterSheet'
import { WellnessTab } from '../src/features/health/WellnessTab'

afterEach(endClean)

const LOG = { log_date: TODAY, bedtime: '23:30:00', wake_time: '06:30:00', sleep_minutes: 420, water_ml: 500, steps: 1000, energy_level: 3, weight_kg: 70, notes: 'Morning', mood: 4, stress: null, mood_tags: [], sleep_quality: null }

describe('the daily health log', () => {
  const page = () => <Health />
  it('a new weight does not put back what another device saved meanwhile', async () => {
    await open({ health_logs: [LOG] }, null, page, 'Weight (kg)')
    await waitFor(() => expect(value('Weight (kg)')).toBe('70'))
    elsewhere('health_logs', { water_ml: 1500, steps: 6000, notes: 'From the web', sleep_quality: 4 })
    await type('Weight (kg)', '69')
    await tap('Update log')
    await waitFor(() => expect(row('health_logs').weight_kg).toBe(69))
    expect(row('health_logs')).toMatchObject({ water_ml: 1500, steps: 6000, notes: 'From the web', sleep_quality: 4 })
    expect(server.sent).toEqual([['health_logs', { log_date: TODAY, weight_kg: 69 }]])
  })
  it('the first save of a day does not empty a log written elsewhere meanwhile', async () => {
    await open({}, null, page, 'Weight (kg)')
    addedElsewhere('health_logs', LOG)
    await type('Weight (kg)', '69')
    await tap('Save log')
    await waitFor(() => expect(row('health_logs').weight_kg).toBe(69))
    expect(row('health_logs')).toMatchObject({ water_ml: 500, notes: 'Morning', bedtime: '23:30:00', energy_level: 3 })
  })
  it('Delete says that the mood check-in of the day goes with it', async () => {
    const ask = jest.spyOn(Alert, 'alert').mockImplementation((_title, _text, buttons) => buttons?.[0].onPress?.()) // Cancel
    await open({ health_logs: [LOG] }, null, page, 'Weight (kg)')
    await fireEvent.press(await screen.findByText('Delete'))
    expect(ask).toHaveBeenCalledWith('Delete the log for 24 Dec?', 'The mood check-in of this day is deleted too.', expect.anything(), expect.anything())
    ask.mockRestore()
  })
  it('a half-typed check-in is still there after a look at another tab', async () => {
    await open({ health_logs: [LOG] }, null, page, 'Weight (kg)')
    const section = (name: string) => fireEvent.press(within(screen.getByLabelText('Health sections')).getByRole('button', { name }))
    await section('Mood')
    await waitFor(() => expect(value('Notes')).toBe('Morning'))
    await type('Notes', 'Morning and more')
    await section('Sleep')
    await section('Mood')
    expect(value('Notes')).toBe('Morning and more')
  })
})

describe('the daily check-in', () => {
  const mood = (rows: any[]) => <WellnessTab logs={rows} today={TODAY} settings={{ water_goal_ml: 3000, week_starts_on: 1 }} />
  it('a mood does not put back the notes and energy saved elsewhere', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', mood, 'Notes')
    elsewhere('health_logs', { notes: 'From the web', energy_level: 5 })
    await fireEvent.press(within(screen.getByLabelText('Mood')).getByText('2'))
    await tap('Save check-in')
    await waitFor(() => expect(row('health_logs').mood).toBe(2))
    expect(row('health_logs')).toMatchObject({ notes: 'From the web', energy_level: 5 })
    expect(server.sent).toEqual([['health_logs', { log_date: TODAY, mood: 2 }]])
  })
})

describe('the health settings', () => {
  const prefs = () => row('user_settings').habit_prefs
  it('a new target weight keeps the height another device has set while the form was open', async () => {
    const stored = (height_cm: number) => ({ habit_prefs: { body: { height_cm, target_weight_kg: 70, target_date: null, start_weight_kg: 75 } } })
    await open({ user_settings: [stored(170)] }, 'user_settings', () => <BodyCard logs={[]} latestKg={75} today={TODAY} />, 'Edit height and target')
    await tap('Edit height and target')
    await elsewhere('user_settings', stored(172))
    await heard('user_settings')
    await type('Target weight (kg)', '68')
    await tap('Save')
    await waitFor(() => expect(prefs().body.target_weight_kg).toBe(68))
    expect(prefs().body.height_cm).toBe(172)
  })
  // The handlers are called, not the events fired, so that something can be changed while a save is on its way.
  const press = (name: string) => act(async () => { (screen.getByRole('button', { name }) as any).props.onClick({ stopPropagation() {}, nativeEvent: {} }) })
  const flip = (name: string) => fireEvent(screen.getByLabelText(name), 'valueChange', true)
  it('reminders: a change made while the last one is being saved stays, and is saved next', async () => {
    await open({ user_settings: [{}] }, 'user_settings', () => <RemindersTab />, 'Save reminders')
    await flip('Bedtime reminder')
    const go = slow()
    await press('Save reminders')
    await flip('Water reminder')
    await go()
    await waitFor(() => expect(prefs().health_reminders?.bedtime.on).toBe(true))
    await press('Save reminders')
    await waitFor(() => expect(prefs().health_reminders.water.on).toBe(true))
  })
  it('recap: a change made while the last one is being saved stays, and is saved next', async () => {
    await open({ user_settings: [{}] }, 'user_settings', () => <InsightsTab logs={[]} workouts={[]} today={TODAY} settings={{ week_starts_on: 1 } as any} />, 'Save reminder')
    await flip('Weekly recap reminder')
    const go = slow()
    await press('Save reminder')
    await fireEvent.press(screen.getByRole('button', { name: 'Wed' }))
    await go()
    await waitFor(() => expect(prefs().health_recap?.on).toBe(true))
    await press('Save reminder')
    await waitFor(() => expect(prefs().health_recap.weekday).toBe(3))
  })
})

it('water: an amount typed while the last one is being saved stays', async () => {
  await open({}, 'water_logs', () => <WaterSheet visible onClose={() => {}} date={TODAY} current={0} goal={3000} />, 'Custom amount (ml)')
  await type('Custom amount (ml)', '300')
  server.during = () => screen.getByLabelText('Custom amount (ml)').props.onChangeText('450')
  await tap('Add')
  await waitFor(() => expect(server.rows.water_logs).toHaveLength(1))
  await screen.findByText('300 ml of 3000 ml today')
  expect(value('Custom amount (ml)')).toBe('450')
})
