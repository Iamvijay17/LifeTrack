import { Keyboard, Platform, StyleSheet } from 'react-native'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { theme } from '@lifetrack/design-tokens'

jest.mock('react-native-safe-area-context', () => {
  const mock = require('react-native-safe-area-context/jest/mock').default
  return { ...mock, useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }
})

const mockAsk = jest.fn()
jest.mock('react-native/Libraries/Utilities/codegenNativeCommands', () => ({ __esModule: true, default: () => new Proxy({}, { get: () => (...a: unknown[]) => mockAsk(...a) }) }))

import { setDisplayPrefs } from '@lifetrack/utils'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Button, Field, Txt } from '../src/ui'
import { Badge, ChipGroup, ProgressBar, Segmented, TimeField } from '../src/ui/controls'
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

describe('Field autoFocus', () => {
  const realOS = Platform.OS
  afterEach(() => { Platform.OS = realOS; jest.useRealTimers(); jest.restoreAllMocks() })
  const pass = (ms: number) => act(async () => { jest.advanceTimersByTime(ms) })
  async function openForm() {
    Platform.OS = 'android'
    jest.useFakeTimers()
    mockAsk.mockClear()
    const heard: (() => void)[] = []
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: () => void) => { if (name === 'keyboardDidShow') heard.push(fn); return { remove() {} } }) as any)
    const ref = { current: null as any }
    await wrap(<Sheet visible title="New" onClose={() => {}}><Field label="Name" autoFocus inputRef={ref} /></Sheet>)
    expect(screen.getByLabelText('Name').props.autoFocus).toBe(false)
    const focus = jest.spyOn(ref.current, 'focus').mockClear()
    const blur = jest.spyOn(ref.current, 'blur').mockClear()
    const focused = jest.spyOn(ref.current, 'isFocused').mockReturnValue(true)
    return { focus, blur, focused, shown: () => act(async () => heard.forEach((fn) => fn())) }
  }
  // Focused at once, a field in a sheet asks for the keyboard before the sheet's window is in front; Android drops that and the keyboard stays away.
  it('waits for the sheet on Android and asks again until the keyboard is there', async () => {
    const f = await openForm()
    expect(f.focus).not.toHaveBeenCalled()
    await pass(300)
    expect(f.focus).toHaveBeenCalledTimes(1)
    await pass(300)
    await pass(300)
    expect(mockAsk).toHaveBeenCalledTimes(2)
    await f.shown()
    for (let i = 0; i < 20; i++) await pass(300)
    expect(mockAsk).toHaveBeenCalledTimes(2)
    expect(f.focus).toHaveBeenCalledTimes(1)
    expect(f.blur).not.toHaveBeenCalled() // that would close a keyboard on its way up
  })
  it('gives up in the end, and at once when another field is in use', async () => {
    await openForm()
    for (let i = 0; i < 20; i++) await pass(300)
    expect(mockAsk).toHaveBeenCalledTimes(9)
    await screen.unmount()
    const f = await openForm()
    await pass(300)
    f.focused.mockReturnValue(false)
    for (let i = 0; i < 20; i++) await pass(300)
    expect(mockAsk).not.toHaveBeenCalled()
  })
  it('leaves other fields and iOS alone', async () => {
    Platform.OS = 'ios'
    await wrap(<><Field label="Name" autoFocus /><Field label="Note" /></>)
    expect(screen.getByLabelText('Name').props.autoFocus).toBe(true)
    expect(screen.getByLabelText('Note').props.autoFocus).toBeFalsy()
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
  it('is written on the 12-hour clock, and still gives a 24-hour value', async () => {
    const onChange = jest.fn()
    await wrap(<TimeField label="Start" value="18:05" onChange={onChange} />)
    await fireEvent.press(screen.getByRole('button', { name: 'Start: 6:05 PM' }))
    expect(screen.getByRole('button', { name: '6 PM' })).toBeSelected()
    await fireEvent.press(screen.getByRole('button', { name: '12 AM' }))
    expect(onChange).not.toHaveBeenCalled() // on the way to 12:30 AM there is a time nobody chose
    await fireEvent.press(screen.getByRole('button', { name: '30' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }))
    expect(onChange.mock.calls).toEqual([['00:30']])
  })
  it('is written on the 24-hour clock when chosen', async () => {
    setDisplayPrefs({ time: '24h' })
    await wrap(<TimeField label="Start" value="18:05" onChange={jest.fn()} />)
    await fireEvent.press(screen.getByRole('button', { name: 'Start: 18:05' }))
    expect(screen.getByRole('button', { name: '18' })).toBeSelected()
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

describe('Segmented', () => {
  it('shrinks a label that does not fit (large text, narrow screen) instead of cutting it', async () => {
    await wrap(<Segmented value="a" onChange={() => {}} options={[{ value: 'a', label: 'Top weight' }, { value: 'b', label: 'Volume' }]} />)
    expect(screen.getByText('Top weight').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.75 })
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
