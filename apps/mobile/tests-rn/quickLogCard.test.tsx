import { Linking, Platform } from 'react-native'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { defaultQuickLog } from '@lifetrack/core/quickLog'

const mockSave = jest.fn(async (..._a: unknown[]) => {})
const mockPermission = jest.fn(async () => 'granted' as 'granted' | 'blocked' | 'denied')
const mockSendTest = jest.fn(async (..._a: unknown[]) => {})
let mockSettings: any = { timezone: 'Asia/Kolkata', water_goal_ml: 3000, habit_prefs: { other: 1 } }
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: mockSettings, row: { id: 'r' }, save: (...a: unknown[]) => mockSave(...a) }) }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-10' }))
jest.mock('../src/data/client', () => ({ store: { shown: () => [] } }))
jest.mock('../src/features/quicklog/index', () => ({ ensureNotificationPermission: () => mockPermission(), quickLogs: { sendTest: (...a: unknown[]) => mockSendTest(...a) } }))
jest.mock('../src/ui/confirm', () => ({ confirm: jest.fn(async () => true) }))
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)

import { QuickLogCard } from '../src/features/quicklog/QuickLogCard'

const show = async () => render(<ThemeProvider><QuickLogCard /></ThemeProvider>)
const press = async (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }))
const savedList = () => (mockSave.mock.calls.at(-1)![0] as any).habit_prefs.quick_logs as any[]
const item = (over: object = {}) => ({ ...defaultQuickLog('water', 'wtr001'), question: 'Water?', ...over })

beforeEach(() => { mockSave.mockClear(); mockSendTest.mockClear(); mockPermission.mockResolvedValue('granted'); mockSettings = { timezone: 'Asia/Kolkata', water_goal_ml: 3000, habit_prefs: { other: 1 } }; Platform.OS = 'android' })
afterEach(cleanup)

describe('quick-log reminders card', () => {
  it('starts empty and adds a water reminder with the suggested buttons, keeping the rest of habit_prefs', async () => {
    await show()
    expect(screen.getByText('Nothing yet. Add one below.')).toBeTruthy()
    await press('＋ Water')
    expect(screen.getByDisplayValue('How much water did you drink?')).toBeTruthy()
    expect(screen.getByText('+250 ml')).toBeTruthy()
    expect(screen.getByText('+500 ml')).toBeTruthy()
    await press('Save')
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect((mockSave.mock.calls[0][0] as any).habit_prefs.other).toBe(1)
    expect(savedList()[0]).toMatchObject({ type: 'water', on: false, values: [250, 500], skip: true })
  })
  it('edits the buttons: reorder, remove, add a custom value', async () => {
    await show()
    await press('＋ Water')
    await press('Move +500 ml earlier')
    await press('Remove +250 ml')
    await fireEvent.changeText(screen.getByLabelText('Another value (ml)'), '300')
    await press('Add')
    await press('Save')
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect(savedList()[0].values).toEqual([500, 300])
  })
  it('does not offer a third value until Skip is turned off', async () => {
    await show()
    await press('＋ Water')
    expect(screen.queryByText('＋ +100 ml')).toBeNull()
    await fireEvent(screen.getByLabelText('Show a Skip button'), 'valueChange', false)
    await press('＋ +100 ml')
    await press('Save')
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect(savedList()[0]).toMatchObject({ skip: false, values: [250, 500, 100] })
  })
  it('will not save a reminder with an empty question', async () => {
    await show()
    await press('＋ Mood')
    await fireEvent.changeText(screen.getByDisplayValue('How are you feeling?'), '')
    expect(screen.getByText('Write the question to ask')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
    expect(mockSave).not.toHaveBeenCalled()
  })
  it('lists saved reminders; switching one on asks for notification permission first', async () => {
    mockSettings = { ...mockSettings, habit_prefs: { quick_logs: [item()] } }
    await show()
    expect(screen.getByText('Water?')).toBeTruthy()
    await fireEvent(screen.getByLabelText('Water? on'), 'valueChange', true)
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect(mockPermission).toHaveBeenCalled()
    expect(savedList()[0].on).toBe(true)
  })
  it('stays off and explains when notifications are blocked', async () => {
    mockPermission.mockResolvedValue('blocked')
    mockSettings = { ...mockSettings, habit_prefs: { quick_logs: [item()] } }
    await show()
    await fireEvent(screen.getByLabelText('Water? on'), 'valueChange', true)
    await waitFor(() => expect(screen.getByText(/blocked for LifeTrack/)).toBeTruthy())
    expect(mockSave).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Open phone settings' })).toBeTruthy()
  })
  it('leads to the phone settings, where a phone that stops apps can be told not to, once a reminder is on', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue()
    mockSettings = { ...mockSettings, habit_prefs: { quick_logs: [item()] } }
    await show()
    expect(screen.queryByRole('button', { name: 'Open phone settings' })).toBeNull()
    await cleanup()
    mockSettings = { ...mockSettings, habit_prefs: { quick_logs: [item({ on: true })] } }
    await show()
    await press('Open phone settings')
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('edits, tests and deletes a saved reminder', async () => {
    mockSettings = { ...mockSettings, habit_prefs: { quick_logs: [item(), { ...defaultQuickLog('sleep', 'slp001'), on: true }] } }
    await show()
    await press('Edit Water?')
    await press('Send a test reminder')
    await waitFor(() => expect(mockSendTest).toHaveBeenCalled())
    expect((mockSendTest.mock.calls[0][0] as any).id).toBe('wtr001')
    await press('Delete')
    await waitFor(() => expect(mockSave).toHaveBeenCalled())
    expect(savedList().map((i) => i.id)).toEqual(['slp001'])
  })
})
