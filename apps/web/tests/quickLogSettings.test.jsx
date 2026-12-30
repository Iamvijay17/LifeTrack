import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pickOption, pickTime } from './pickers'

const mocks = vi.hoisted(() => ({ save: vi.fn(), settings: {}, toastError: vi.fn() }))
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ settings: mocks.settings, row: { id: 'r' }, save: mocks.save }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: mocks.toastError, success: vi.fn() }) }))

import { QuickLogSettings } from '@/features/notifications/QuickLogSettings'
import { defaultQuickLog } from '@lifetrack/core/quickLog'

const saved = () => mocks.save.mock.calls.at(-1)[0].habit_prefs.quick_logs
const withItems = (items) => {
  mocks.settings = { habit_prefs: { theme_note: 'keep', quick_logs: items } }
}

beforeEach(() => {
  mocks.save.mockReset().mockResolvedValue(undefined)
  mocks.toastError.mockReset()
  mocks.settings = { habit_prefs: { theme_note: 'keep' } }
})
afterEach(cleanup)

describe('quick-log settings on the web', () => {
  it('starts empty and adds a water reminder with the suggested question and buttons', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    expect(screen.getByText(/Nothing yet/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Water/ }))
    const editor = screen.getByRole('group', { name: 'New quick-log reminder' })
    expect(within(editor).getByDisplayValue('How much water did you drink?')).toBeInTheDocument()
    expect(within(editor).getByText('+250 ml')).toBeInTheDocument()
    expect(within(editor).getByText('+500 ml')).toBeInTheDocument()
    await user.click(within(editor).getByRole('button', { name: 'Save' }))
    const [item] = saved()
    expect(item).toMatchObject({ type: 'water', on: false, values: [250, 500], skip: true })
    expect(mocks.save.mock.calls[0][0].habit_prefs.theme_note).toBe('keep') // the rest of habit_prefs is untouched
  })
  it('edits the question, reorders, removes and adds a custom value', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Water/ }))
    const q = screen.getByDisplayValue('How much water did you drink?')
    await user.clear(q)
    await user.type(q, 'Drink up?')
    await user.click(screen.getByRole('button', { name: 'Move +500 ml earlier' }))
    await user.click(screen.getByRole('button', { name: 'Remove +250 ml' }))
    await user.type(screen.getByLabelText(/Another value/), '300')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved()[0]).toMatchObject({ question: 'Drink up?', values: [500, 300] })
  })
  it('refuses a value that does not fit and says why, and disables Save for an empty question', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Water/ }))
    await user.click(screen.getByRole('button', { name: 'Remove +500 ml' }))
    await user.type(screen.getByLabelText(/Another value/), '9999')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(mocks.toastError).toHaveBeenCalled()
    await user.clear(screen.getByDisplayValue('How much water did you drink?'))
    expect(screen.getByText('Write the question to ask')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
  it('allows a third button only without Skip', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Water/ }))
    expect(screen.queryByText('+ +100 ml')).toBeNull() // no room: two buttons and Skip
    await user.click(screen.getByRole('switch', { name: 'Show a Skip button' }))
    await user.click(screen.getByText('+ +100 ml'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved()[0]).toMatchObject({ skip: false, values: [250, 500, 100] })
  })
  it('sets set times and days, and a mood reminder has its own buttons', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Mood/ }))
    expect(screen.getByText('Okay (3)')).toBeInTheDocument()
    expect(screen.getByText('Great (5)')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Another value/)).toBeNull()
    await pickTime(user, screen.getByLabelText('Add a time'), '09:30')
    await user.click(screen.getByRole('button', { name: 'Add time' }))
    await user.click(screen.getByRole('button', { name: 'Sat' })) // turn Saturday off
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved()[0]).toMatchObject({ type: 'mood', schedule: { mode: 'times', times: ['09:30', '20:00'] }, days: [0, 1, 2, 3, 4, 5] })
  })
  it('switches between every-so-often and set times', async () => {
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Water/ }))
    expect(screen.getByLabelText('From')).toBeInTheDocument()
    await pickOption(user, screen.getByLabelText('When'), 'times')
    expect(screen.getByLabelText('Add a time')).toBeInTheDocument()
  })
  it('lists what is saved, turns one on, edits and deletes it', async () => {
    withItems([
      { ...defaultQuickLog('water', 'wtr001'), question: 'Water?' },
      { ...defaultQuickLog('sleep', 'slp001'), on: true },
    ])
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    expect(screen.getByText('Water?')).toBeInTheDocument()
    expect(screen.getByText(/Every 60 min, 9:00 AM to 9:00 PM · \+250 ml, \+500 ml/)).toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: 'Water? on' }))
    expect(saved().find((i) => i.id === 'wtr001').on).toBe(true)
    expect(saved().find((i) => i.id === 'slp001').on).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Edit Water?' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(saved().map((i) => i.id)).toEqual(['slp001'])
  })
  it('says so when it cannot save, and keeps the editor open', async () => {
    mocks.save.mockRejectedValue(new Error('column does not exist'))
    const user = userEvent.setup()
    render(<QuickLogSettings />)
    await user.click(screen.getByRole('button', { name: /Water/ }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining("Couldn't save"))
    expect(screen.getByRole('group', { name: 'New quick-log reminder' })).toBeInTheDocument()
  })
})
