// The shared parts that make a tap answer at once and once only: useAction, useWanted (ticks and switches), useAddOnce, the keyboard's Next, the refused field.
import { useRef } from 'react'
import { Alert, Linking, Text, View } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { loseAnswer, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, open, press, tap } from './savesKit'
import { useAction } from '../src/hooks/useAction'
import { useAddOnce } from '../src/hooks/useAddOnce'
import { useFieldChain } from '../src/hooks/useFieldChain'
import { openLink } from '../src/lib/openLink'
import type { Box, ScrollPage } from '../src/lib/toTop'
import { Button, Field, type InputRef } from '../src/ui'
import { SavedSwitch } from '../src/ui/controls'
import { FieldError, ShowsFaults } from '../src/ui/faults'
import { CheckCircle } from '../src/ui/motion'

let alert: jest.SpyInstance
beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}) })
afterEach(async () => { await endClean(); alert.mockRestore() })
const show = (view: () => React.ReactElement) => { const View = view; return open({}, null, () => <View />) }
/** A save that ends when the test says so. */
const held = () => {
  const ends: { ok: () => void; fail: () => void }[] = []
  const save = jest.fn((..._what: unknown[]) => new Promise<void>((ok, fail) => { ends.push({ ok, fail: () => fail(new Error('No connection')) }) }))
  return { save, end: (i: number, how: 'ok' | 'fail' = 'ok') => act(async () => { ends[i]![how]() }) }
}

describe('useAction', () => {
  const A = { id: 'a', name: 'A' }, B = { id: 'b', name: 'B' }
  it('ignores a second tap on the same record, not one on another, and tells which are being saved', async () => {
    const { save, end } = held()
    await show(() => {
      const [run, , saving] = useAction(save)
      return <>{[A, B].map((r) => <Button key={r.id} title={r.name} onPress={() => run(r)} />)}<Text>{`saving ${[A, B].filter((r) => saving(r.id)).map((r) => r.name).join()}`}</Text></>
    })
    await press('A'); await press('A'); await press('B')
    expect(save.mock.calls).toEqual([[A], [B]])
    screen.getByText('saving A,B')
    await end(0)
    screen.getByText('saving B')
    await press('A')
    expect(save).toHaveBeenCalledTimes(3)
    await end(1, 'fail')
    expect(alert).toHaveBeenCalledWith('Could not save', 'No connection')
  })
  it('`per` says what a repeat is when it is not the record', async () => {
    const { save } = held()
    await show(() => {
      const [run] = useAction(save, { per: (_r, day) => day })
      return <><Button title="Monday" onPress={() => run(A, 1)} /><Button title="Tuesday" onPress={() => run(A, 2)} /></>
    })
    await press('Monday'); await press('Monday'); await press('Tuesday')
    expect(save.mock.calls).toEqual([[A, 1], [A, 2]])
  })
})

describe.each([
  ['a switch', (on: boolean, save: () => unknown) => <SavedSwitch label="It" value={on} onChange={save} />, () => fireEvent(screen.getByLabelText('It'), 'valueChange', true), () => screen.getByLabelText('It').props.value as boolean],
  ['a tick', (on: boolean, save: () => unknown) => <CheckCircle done={on} label="It" onPress={save} />, () => fireEvent.press(screen.getByLabelText('It')), () => !!screen.getByLabelText('It').props.accessibilityState?.checked],
] as [string, (on: boolean, save: () => unknown) => React.ReactElement, () => Promise<unknown>, () => boolean][])('%s', (_what, view, use, on) => {
  it('changes at once, ignores further taps, and goes back when the save failed', async () => {
    const { save, end } = held()
    const { rerender } = await open({}, null, () => view(false, () => save()))
    await use()
    await waitFor(() => expect(on()).toBe(true))
    await use()
    expect(save).toHaveBeenCalledTimes(1)
    await end(0, 'fail')
    await waitFor(() => expect(on()).toBe(false))
    await use()
    await waitFor(() => expect(on()).toBe(true))
    await end(1)
    await rerender(() => view(true, () => save()))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(on()).toBe(true)
  })
})

it('useAddOnce: tapped again after the answer got lost, there is one record; the next one is another', async () => {
  const day = { workout_date: TODAY, name: 'Rest', kind: 'rest', status: 'completed' }
  await show(() => {
    const [add] = useAddOnce('workouts')
    return <Button title="Rest day" onPress={() => add(TODAY, day as never)} />
  })
  loseAnswer()
  await tap('Rest day')
  await waitFor(() => expect(alert).toHaveBeenCalled())
  await tap('Rest day')
  expect(server.rows.workouts).toHaveLength(1)
  await tap('Rest day')
  await waitFor(() => expect(server.rows.workouts).toHaveLength(2))
})

it('the keyboard\'s Next goes to the next field, and the last one has none', async () => {
  const focus = jest.fn()
  await show(() => {
    const chain = useFieldChain(['a', 'b'])
    const b = chain('b')
    return <><Field label="A" value="" {...chain('a')} /><Field label="B" value="" {...b} inputRef={() => b.inputRef({ focus } as unknown as InputRef)} /></>
  })
  expect(screen.getByLabelText('A').props.returnKeyType).toBe('next')
  expect(screen.getByLabelText('B').props.returnKeyType).toBeUndefined()
  await fireEvent(screen.getByLabelText('A'), 'submitEditing')
  expect(focus).toHaveBeenCalledTimes(1)
})

it('a refused save brings the first field that says why into view', async () => {
  const scrollTo = jest.fn()
  let part: Box | null = null
  const Form = ({ refused }: { refused: number }) => {
    const list = useRef({ getInnerViewRef: () => ({}), scrollTo } as unknown as ScrollPage)
    return <><View ref={(v: Box | null) => { part = v }} /><ShowsFaults refused={refused} list={list}><FieldError>{refused ? 'Needed' : ''}</FieldError><FieldError>{refused ? 'Also needed' : ''}</FieldError></ShowsFaults></>
  }
  const { rerender } = await open({}, null, () => <Form refused={0} />)
  const places = [700, 300]
  // every stand-in for a native view shares this function
  const measure = (part as unknown as { measureLayout: jest.Mock }).measureLayout.mockImplementation((_page, tell) => tell(0, places.shift()))
  await rerender(() => <Form refused={1} />)
  expect(scrollTo.mock.lastCall).toEqual([{ y: 190, animated: true }])
  measure.mockReset()
})

it('a link that nothing on the phone opens is said, instead of nothing happening', async () => {
  const no = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no app'))
  openLink('https://example.com')
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not open the link', expect.any(String)))
  no.mockRestore()
})
