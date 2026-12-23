import { Keyboard, StyleSheet } from 'react-native'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { theme } from '@lifetrack/design-tokens'

jest.mock('react-native-safe-area-context', () => {
  const mock = require('react-native-safe-area-context/jest/mock').default
  return { ...mock, useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }
})

import { setDisplayPrefs } from '@lifetrack/utils'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Button, Field, Txt } from '../src/ui'
import { Badge, ChipGroup, DataGate, ProgressBar, TimeField } from '../src/ui/controls'
import { Sheet } from '../src/ui/Sheet'

const wrap = async (ui: React.ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>)

describe('Button', () => {
  it('calls onPress', async () => {
    const onPress = jest.fn()
    await wrap(<Button title="Save" onPress={onPress} />)
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }))
    expect(onPress).toHaveBeenCalledTimes(1)
  })
  it('does not fire while loading or disabled (no duplicate submissions)', async () => {
    const onPress = jest.fn()
    await wrap(<><Button title="Busy" onPress={onPress} loading /><Button title="Off" onPress={onPress} disabled /></>)
    await fireEvent.press(screen.getByRole('button', { name: 'Off' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Busy' }))
    expect(onPress).not.toHaveBeenCalled()
  })
})

describe('DataGate', () => {
  // As tall as its list, the wrapper leaves nothing to scroll and the rows below the edge of the screen cannot be reached (Planner, November to December 2026).
  it('gives a list that scrolls by itself only the room left on the screen', async () => {
    const gate = (loading: boolean, fill?: boolean) => wrap(<DataGate loading={loading} error={null} onRetry={() => {}} fill={fill}><Txt>Rows</Txt></DataGate>)
    await gate(false, true)
    expect(StyleSheet.flatten(screen.getByText('Rows').parent!.props.style).flex).toBe(1)
    await cleanup()
    await gate(false)
    expect(StyleSheet.flatten(screen.getByText('Rows').parent!.props.style).flex).toBeUndefined() // inside a ScrollView it must be as tall as its content
    await cleanup()
    await gate(true, true)
    expect(StyleSheet.flatten(screen.getByLabelText('Loading').props.style).paddingHorizontal).toBe(16)
  })
})

describe('ChipGroup', () => {
  it('marks the selected option and reports a new choice', async () => {
    const onChange = jest.fn()
    await wrap(<ChipGroup label="Repeats" value="daily" options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Weekly' }]} onChange={onChange} />)
    expect(screen.getByRole('button', { name: 'Every day' })).toBeSelected()
    expect(screen.getByRole('button', { name: 'Weekly' })).not.toBeSelected()
    await fireEvent.press(screen.getByRole('button', { name: 'Weekly' }))
    expect(onChange).toHaveBeenCalledWith('weekly')
  })
})

describe('TimeField', () => {
  afterEach(() => setDisplayPrefs({ time: 'auto' }))
  it('is written on the 12-hour clock when chosen, and still gives a 24-hour value', async () => {
    setDisplayPrefs({ time: '12h' })
    const onChange = jest.fn()
    await wrap(<TimeField label="Start" value="18:05" onChange={onChange} />)
    await fireEvent.press(screen.getByRole('button', { name: 'Start: 6:05 PM' }))
    expect(screen.getByRole('button', { name: '6 PM' })).toBeSelected()
    await fireEvent.press(screen.getByRole('button', { name: '12 AM' }))
    expect(onChange).toHaveBeenCalledWith('00:05')
  })
})

describe('ProgressBar', () => {
  it.each([[-5, 0], [42.4, 42], [250, 100]])('clamps %s to %s', async (value, now) => {
    await wrap(<ProgressBar value={value} label="Goal" />)
    expect(screen.getByRole('progressbar', { name: 'Goal' })).toHaveAccessibilityValue({ min: 0, max: 100, now })
  })
})

describe('Field', () => {
  it('keeps its own look when the caller makes it taller', async () => {
    await wrap(<Field label="Notes" value="hello" multiline style={{ minHeight: 80, textAlignVertical: 'top' }} />)
    const style = StyleSheet.flatten(screen.getByLabelText('Notes').props.style)
    expect(style).toMatchObject({ minHeight: 80, borderWidth: 1, fontSize: 16 })
    expect([theme('light').foreground, theme('dark').foreground]).toContain(style.color)
  })
})

describe('Badge', () => {
  it.each(['neutral', 'primary', 'success', 'warning', 'danger'] as const)('%s: the text stands on a see-through tint of its colour', async (tone) => {
    await wrap(<Badge tone={tone}>Overdue</Badge>)
    const style = StyleSheet.flatten(screen.getByText('Overdue').props.style)
    expect(style.backgroundColor).toMatch(/^rgba\(\d+, \d+, \d+, 0\.13\)$/)
  })
})

describe('Sheet', () => {
  it('a long title leaves room for Cancel', async () => {
    await wrap(<Sheet visible title={'A very long title '.repeat(8)} onClose={() => {}}><Txt>Body</Txt></Sheet>)
    expect(StyleSheet.flatten(screen.getByRole('header').props.style)).toMatchObject({ flex: 1 })
    expect(screen.getByText('Cancel')).toBeOnTheScreen()
  })
  it('keeps clear of the system bar, except while the keyboard covers that bar', async () => {
    const on: Record<string, () => void> = {}
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((e: string, cb: () => void) => { on[e] = cb; return { remove: () => {} } }) as any)
    await wrap(<Sheet visible title="New task" onClose={() => {}} footer={<Button title="Add" onPress={() => {}} />}><Txt>Body</Txt></Sheet>)
    const pad = () => StyleSheet.flatten(screen.getByTestId('sheet').props.style).paddingBottom
    expect(pad()).toBe(56)
    await act(async () => { on.keyboardDidShow() })
    expect(pad()).toBe(8)
    await act(async () => { on.keyboardDidHide() })
    expect(pad()).toBe(56)
    spy.mockRestore()
  })
})
