import { cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { addDays } from '@lifetrack/utils'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { InsightsTab } from '../src/features/health/InsightsTab'
import { rowOf } from '../tests/rows'

const mockSave = jest.fn(async () => {})
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: { week_starts_on: 1 }, save: mockSave }) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))

const TODAY = '2026-12-16'
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } } // the time picker is a sheet
const show = (logs: any[]) => render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><InsightsTab logs={logs} workouts={[]} today={TODAY} settings={rowOf('user_settings', { week_starts_on: 1 })} /></ThemeProvider></SafeAreaProvider>)

afterEach(async () => { await cleanup() })

describe('Health insights on the phone', () => {
  it('says what is missing instead of showing zeros', async () => {
    await show([])
    expect(screen.getByText('Nothing was logged in this period.')).toBeTruthy()
    expect(screen.getByText(/Not available yet/)).toBeTruthy()
  })

  it('shows a comparison with the number of days behind each side', async () => {
    const logs = Array.from({ length: 12 }, (_, i) => ({ log_date: addDays(TODAY, -i), sleep_minutes: i < 6 ? 480 : 360, energy_level: i < 6 ? 4 : 2, water_ml: 0, steps: 0 }))
    await show(logs)
    expect(screen.getByText('Sleep goal and energy')).toBeTruthy()
    expect(screen.getAllByText('6 days')).toHaveLength(2)
    expect(screen.getByText(/not what caused what/)).toBeTruthy()
  })

  it('saves the weekly reminder', async () => {
    await show([])
    await fireEvent(screen.getByLabelText('Weekly recap reminder'), 'valueChange', true)
    await fireEvent.press(screen.getByLabelText('Save reminder'))
    expect(mockSave).toHaveBeenCalledWith({ habit_prefs: { health_recap: { on: true, weekday: 1, time: '09:00' } } }, expect.anything())
  })
})
