// Sleep & Health with the real store: what has been entered is not lost to a slow connection, another device, another day or midnight, and a save
// sends only what was changed. (The journal is in journal.test.jsx, the edit dialogs in editForms.test.jsx.)
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { addedElsewhere, elsewhere, refuse, server } from '@lifetrack/data/testing/tableServer'
import { pickOption, pickTime } from './pickers'
import { TODAY, YESTERDAY, click, open, row, slow, startEmpty, type } from './savesKit'
import * as store from '@/hooks/store'
import { BodyCard } from '@/features/health/BodyCard'
import { DailyLogForm } from '@/features/health/DailyLogForm'
import HealthPage from '@/features/health/HealthPage'
import { InsightsTab } from '@/features/health/InsightsTab'
import { RemindersTab } from '@/features/health/RemindersTab'
import { SleepTab } from '@/features/health/SleepTab'
import { WaterDialog } from '@/features/health/WaterDialog'
import { WellnessTab } from '@/features/health/WellnessTab'

beforeEach(() => {
  startEmpty()
  vi.clearAllMocks()
})

/** The store shows the save at once; then the server says no. */
const refused = async (save) => {
  const go = slow()
  refuse()
  await click(save)
  await go()
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
}
const LOG = {
  log_date: TODAY,
  bedtime: '23:30:00',
  wake_time: '06:30:00',
  sleep_minutes: 420,
  water_ml: 500,
  steps: 1000,
  energy_level: 3,
  weight_kg: 70,
  notes: 'Morning',
  mood: 4,
  stress: null,
  mood_tags: [],
  sleep_quality: null,
  sleep_disturbances: [],
}

describe('the daily health log', () => {
  const form = (day) => (rows) => <DailyLogForm day={day} today={TODAY} log={rows.find((h) => h.log_date === day)} onDayChange={() => {}} />

  it('a new weight does not put back what another device saved meanwhile', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', form(TODAY), 'Update log')
    elsewhere('health_logs', { water_ml: 1500, steps: 6000, notes: 'From the phone', sleep_quality: 4 })
    await type(/^weight/i, '69')
    await click('Update log')
    await waitFor(() => expect(row('health_logs').weight_kg).toBe(69))
    expect(row('health_logs')).toMatchObject({ water_ml: 1500, steps: 6000, notes: 'From the phone', sleep_quality: 4 })
    expect(server.sent).toEqual([['health_logs', { log_date: TODAY, weight_kg: 69 }]])
  })
  it('bed and wake time go together, with the length', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', form(TODAY), 'Update log')
    elsewhere('health_logs', { bedtime: '21:00:00', wake_time: '05:00:00', sleep_minutes: 480 })
    await pickTime(userEvent, screen.getByLabelText('Wake-up'), '07:30')
    await click('Update log')
    await waitFor(() =>
      expect(server.sent).toEqual([['health_logs', { log_date: TODAY, bedtime: '23:30', wake_time: '07:30', sleep_minutes: 480 }]]),
    )
  })
  it('the first save of a day does not empty a log written elsewhere meanwhile', async () => {
    await open({}, 'health_logs', form(TODAY), 'Save log')
    addedElsewhere('health_logs', LOG)
    await type(/^weight/i, '69')
    await click('Save log')
    await waitFor(() => expect(row('health_logs').weight_kg).toBe(69))
    expect(row('health_logs')).toMatchObject({ water_ml: 500, notes: 'Morning', bedtime: '23:30:00', energy_level: 3 })
  })
  it('what was typed stays when the first save of a day is refused', async () => {
    await open({}, 'health_logs', form(TODAY), 'Save log')
    await type(/^weight/i, '69')
    await refused('Save log')
    expect(screen.getByLabelText(/^weight/i)).toHaveValue(69)
    await click('Save log')
    await waitFor(() => expect(row('health_logs').weight_kg).toBe(69))
  })
  it('Delete says that the mood check-in of the day goes with it', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', form(TODAY), 'Delete')
    await click('Delete')
    expect(await screen.findByRole('dialog')).toHaveTextContent('Delete the log for 24 Dec?')
    expect(screen.getByRole('dialog')).toHaveTextContent('The mood check-in of this day is deleted too.')
  })
})

describe('the daily check-in', () => {
  const mood = (rows) => <WellnessTab logs={rows} today={TODAY} settings={{ water_goal_ml: 3000, week_starts_on: 1 }} />

  it('a mood does not put back the notes and energy saved elsewhere', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', mood, 'Save check-in')
    elsewhere('health_logs', { notes: 'From the phone', energy_level: 5 })
    await click('Mood 2 of 5')
    await click('Save check-in')
    await waitFor(() => expect(row('health_logs').mood).toBe(2))
    expect(row('health_logs')).toMatchObject({ notes: 'From the phone', energy_level: 5 })
    expect(server.sent).toEqual([['health_logs', { log_date: TODAY, mood: 2 }]])
  })
  it('a pick made while a save is running can still be saved', async () => {
    await open({ health_logs: [LOG] }, 'health_logs', mood, 'Save check-in')
    await click('Mood 2 of 5')
    const go = slow()
    await click('Save check-in')
    await click('Stress 4 of 5')
    await go()
    await waitFor(() => expect(row('health_logs').mood).toBe(2))
    await click('Save check-in')
    await waitFor(() => expect(row('health_logs').stress).toBe(4), { timeout: 2000 })
  })
  it('a save that ends after moving to another day leaves that day to be saved', async () => {
    await open({ health_logs: [LOG, { ...LOG, log_date: YESTERDAY }] }, 'health_logs', mood, 'Save check-in')
    await click('Mood 2 of 5')
    const go = slow()
    await click('Save check-in')
    await click('Previous day')
    await click('Mood 5 of 5')
    await go()
    await waitFor(() => expect(row('health_logs').mood).toBe(2))
    await click('Save check-in')
    await waitFor(() => expect(row('health_logs', 1).mood).toBe(5), { timeout: 2000 })
    expect(row('health_logs').mood).toBe(2)
  })
  it('what was picked stays when the first save of a day is refused', async () => {
    await open({}, 'health_logs', mood, 'Save check-in')
    await click('Mood 2 of 5')
    await refused('Save check-in')
    expect(screen.getByRole('button', { name: 'Mood 2 of 5' })).toHaveAttribute('aria-pressed', 'true')
    await click('Save check-in')
    await waitFor(() => expect(row('health_logs').mood).toBe(2))
  })
  it('a half-typed check-in is still there after a look at another Health tab', async () => {
    await open({ health_logs: [LOG] }, null, () => <HealthPage />)
    const tabs = await screen.findByRole('tablist', { name: 'Health sections' })
    const section = (name) => userEvent.click(within(tabs).getByRole('tab', { name }))
    const notes = () => within(screen.getByRole('button', { name: 'Save check-in' }).closest('form')).getByLabelText('Notes')
    await section('Mood')
    await userEvent.type(notes(), ' and more')
    await section('Sleep')
    await section('Mood')
    expect(notes()).toHaveValue('Morning and more')
  })
})

describe('the health settings', () => {
  const prefs = () => row('user_settings').habit_prefs
  it('a new target weight keeps the height another device has set while the form was open', async () => {
    const stored = (height_cm) => ({ habit_prefs: { body: { height_cm, target_weight_kg: 70, target_date: null, start_weight_kg: 75 } } })
    await open({ user_settings: [stored(170)] }, 'user_settings', () => <BodyCard logs={[]} latestKg={75} today={TODAY} />, 'Edit')
    await click('Edit')
    elsewhere('user_settings', stored(172))
    await act(() => store.refetch('user_settings'))
    await type(/^Target weight/, '68')
    await click('Save')
    await waitFor(() => expect(prefs().body.target_weight_kg).toBe(68))
    expect(prefs().body.height_cm).toBe(172)
  })
  it.each([
    [
      'reminder',
      () => <RemindersTab />,
      'Save reminders',
      'Bedtime reminder',
      'Water reminder',
      () => prefs().health_reminders?.bedtime.on,
      () => prefs().health_reminders.water.on,
    ],
    [
      'recap',
      () => <InsightsTab logs={[]} workouts={[]} today={TODAY} settings={{ week_starts_on: 1 }} />,
      'Save reminder',
      'Weekly recap reminder',
      'Day',
      () => prefs().health_recap?.on,
      () => prefs().health_recap.weekday === 3,
    ],
  ])(
    '%s: a change made while the last one is being saved stays, and is saved next',
    async (_what, view, save, first, second, saved, savedNext) => {
      await open({ user_settings: [{}] }, 'user_settings', view, save)
      await userEvent.click(screen.getByRole('switch', { name: first }))
      const go = slow()
      await click(save)
      if (second === 'Day') await pickOption(userEvent, screen.getByLabelText('Day'), '3')
      else await userEvent.click(screen.getByRole('switch', { name: second }))
      await go()
      await waitFor(() => expect(saved()).toBe(true))
      await waitFor(() => expect(screen.getByRole('button', { name: save })).toBeEnabled(), { timeout: 2000 })
      await click(save)
      await waitFor(() => expect(savedNext()).toBe(true))
    },
  )
})

it('a nap being typed stays when midnight passes', async () => {
  const tab = (today) => () => <SleepTab logs={[]} today={today} goalMinutes={480} />
  const { rerender } = await open({}, null, tab(YESTERDAY), 'Add sleep')
  await click('Add sleep')
  await type('Notes', 'On the train')
  rerender(tab(TODAY))
  expect(screen.getByLabelText('Notes')).toHaveValue('On the train')
})

it('water: an amount typed while the last one is being saved stays', async () => {
  await open({}, null, () => <WaterDialog open date={TODAY} onOpenChange={() => {}} />, 'Add')
  const amount = () => screen.getByLabelText('Custom amount in ml')
  await type('Custom amount in ml', '300')
  const go = slow()
  await click('Add')
  await type('Custom amount in ml', '450')
  await go()
  await waitFor(() => expect(server.rows.water_logs).toHaveLength(1))
  await screen.findByText('300 ml of 3,000 ml today')
  expect(amount()).toHaveValue(450)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled())
  await click('Add')
  await waitFor(() => expect(server.rows.water_logs.map((w) => w.amount_ml)).toEqual([300, 450]))
  await waitFor(() => expect(amount()).toHaveValue(null))
})
