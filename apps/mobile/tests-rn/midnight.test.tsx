// Midnight passes while something is being entered: what was typed stays, and is saved on the day (or month) it was entered for.
// (The forms in sheets are in sheetSaves.test.tsx and moneySaves.test.tsx.)
import { Alert } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'

const mockClock = { today: '2026-12-24', hear: new Set<() => void>() }
jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/hooks/useToday', () => {
  const { useSyncExternalStore } = require('react')
  const subscribe = (f: () => void) => { mockClock.hear.add(f); return () => { mockClock.hear.delete(f) } }
  return { useToday: () => useSyncExternalStore(subscribe, () => mockClock.today) }
})
jest.mock('expo-router', () => ({ usePreventRemove: () => {}, useRouter: () => ({ push: jest.fn(), back: jest.fn(), setParams: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))

import { server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, open, press, row, tap, type, value } from './savesKit'
import Finance from '../app/(app)/(tabs)/finance'
import Health from '../app/(app)/module/health'
import Notes from '../app/(app)/module/notes'

const TOMORROW = '2026-12-25'
const itIs = (day: string) => act(async () => { mockClock.today = day; mockClock.hear.forEach((f) => f()) })
beforeEach(() => { mockClock.today = TODAY })
afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation

describe('the journal', () => {
  const journal = async () => {
    await open({}, null, () => <Notes />)
    await fireEvent.press(await screen.findByText('Journal'))
    await screen.findByLabelText('Reflection')
  }
  it('keeps its text and its day, and goes to the new day once saved', async () => {
    await journal()
    await type('Reflection', 'A long day')
    await itIs(TOMORROW)
    expect(value('Reflection')).toBe('A long day')
    screen.getByText('How was Thursday?')
    await tap('Save entry')
    await waitFor(() => expect(row('journal_entries')).toMatchObject({ entry_date: TODAY, content: 'A long day' }))
    await screen.findByText('How was Friday?')
    expect(value('Reflection')).toBe('')
    expect(server.rows.journal_entries).toHaveLength(1)
  })
  it('goes to the new day at once when nothing is typed', async () => {
    await journal()
    await itIs(TOMORROW)
    screen.getByText('How was Friday?')
  })
  it('another day that is chosen asks before it replaces what was typed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    const answer = (label: string) => act(async () => { alert.mock.lastCall![2]!.find((b) => b.text === label)!.onPress!() })
    await journal()
    await type('Reflection', 'A long day')
    await itIs(TOMORROW)
    await press('Next day')
    await answer('Keep editing')
    screen.getByText('How was Thursday?')
    expect(value('Reflection')).toBe('A long day')
    await press('Next day')
    await answer('Discard')
    screen.getByText('How was Friday?')
    expect(value('Reflection')).toBe('')
    expect(alert).toHaveBeenCalledTimes(2)
    alert.mockRestore()
  })
  it('its text is still there after a look at the notes', async () => {
    await journal()
    await type('Reflection', 'A long day')
    await fireEvent.press(screen.getByRole('tab', { name: 'Notes' }))
    await fireEvent.press(screen.getByRole('tab', { name: 'Journal' }))
    expect(value('Reflection')).toBe('A long day')
  })
})

describe('health', () => {
  const page = async () => { await open({}, null, () => <Health />); await screen.findByLabelText('Steps', {}, { timeout: 8000 }) }
  it('the daily log', async () => {
    await page()
    await type('Steps', '4000')
    await itIs(TOMORROW)
    expect(value('Steps')).toBe('4000')
    await tap('Save log')
    await waitFor(() => expect(row('health_logs')).toMatchObject({ log_date: TODAY, steps: 4000 }))
    await waitFor(() => expect(value('Steps')).toBe(''))
  }, 30000)
  it('the daily log with nothing typed goes to the new day', async () => {
    await page()
    await itIs(TOMORROW)
    await type('Steps', '10')
    await tap('Save log')
    await waitFor(() => expect(row('health_logs')).toMatchObject({ log_date: TOMORROW, steps: 10 }))
  }, 30000)
  it('the mood check-in', async () => {
    await page()
    await tap('Mood')
    await tap('Calm')
    await itIs(TOMORROW)
    expect(screen.getByRole('button', { name: 'Calm' })).toBeSelected()
    await tap('Save check-in')
    await waitFor(() => expect(row('health_logs')).toMatchObject({ log_date: TODAY, mood_tags: ['Calm'] }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Calm' })).not.toBeSelected())
  }, 30000)
})

describe("a month's budget is saved for the month it was typed for", () => {
  beforeEach(async () => { mockClock.today = '2026-12-31'; await open({}, null, () => <Finance />) })
  it('the whole month', async () => {
    await fireEvent.press(await screen.findByLabelText('Edit monthly budget'))
    await type('Monthly expense budget', '25000')
    await itIs('2027-01-01')
    expect(value('Monthly expense budget')).toBe('25000')
    screen.getByText('Budget for December 2026')
    await tap('Save budget')
    await waitFor(() => expect(row('budgets')).toMatchObject({ month: '2026-12-01', category: '', amount_paise: 2500000 }))
  })
  it('one category', async () => {
    await fireEvent.press(await screen.findByText('＋ Category budget'))
    await fireEvent.press((await screen.findAllByText('Food')).at(-1)!)
    await screen.findByLabelText('Monthly budget')
    await type('Monthly budget', '8000')
    await itIs('2027-01-01')
    await tap('Save budget')
    await waitFor(() => expect(row('budgets')).toMatchObject({ month: '2026-12-01', category: 'Food', amount_paise: 800000 }))
  })
})
