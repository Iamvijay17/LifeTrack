import { useEffect, useLayoutEffect, useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { useRecordForm } from '@/hooks/useRecordForm'

const schema = z.object({ minutes: z.string().regex(/^\d+$/, 'Minutes: a number.'), note: z.string() })
const typeInto = (input, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

let form // the hook's own answer, for what a page does with it

/**
 * `typeAt`: something is typed right after the form took over that version of the record, before React has drawn again (a slow phone).
 * `typeAsShown`, `saveAsShown`: the same, one moment earlier: that version is on the screen, and nothing else has run yet.
 */
function Form({ version, minutes, note = '', recordKey = 'one', typeAt, typeAsShown, saveAsShown, onSave = () => {} }) {
  form = useRecordForm({ schema, recordKey, version, valuesFor: () => ({ minutes, note }) })
  const { register, formState } = form
  useLayoutEffect(() => {
    if (typeAsShown === version) typeInto(document.querySelector('[name=minutes]'), '90')
    if (saveAsShown === version) document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  }, [version, typeAsShown, saveAsShown])
  useEffect(() => {
    if (typeAt === version) typeInto(document.querySelector('[name=minutes]'), '90')
  }, [version, typeAt])
  return (
    <form onSubmit={form.handleSubmit(onSave)}>
      <input aria-label="Minutes" {...register('minutes')} />
      <p>{formState.errors.minutes?.message}</p>
      <input aria-label="Note" {...register('note')} />
      <button disabled={!formState.isDirty}>Save</button>
    </form>
  )
}

describe('useRecordForm', () => {
  it('keeps what is typed in the moment the record arrives, and it can be saved', () => {
    const { rerender } = render(<Form version="1" minutes="120" typeAt="2" />)
    rerender(<Form version="2" minutes="120" note="from elsewhere" typeAt="2" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('90')
    expect(screen.getByLabelText('Note')).toHaveValue('from elsewhere')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('keeps what is typed as soon as the form is there', () => {
    render(<Form version="1" minutes="120" typeAt="1" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('90')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('lets a value be saved that was typed the moment the form came on the screen', () => {
    render(<Form version="1" minutes="120" typeAsShown="1" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('90')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('lets a value be saved that was typed the moment a change from elsewhere came on the screen', () => {
    const { rerender } = render(<Form version="1" minutes="120" typeAsShown="2" />)
    rerender(<Form version="2" minutes="120" note="from elsewhere" typeAsShown="2" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('90')
    expect(screen.getByLabelText('Note')).toHaveValue('from elsewhere')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('lets a value be saved when the record changes twice in a row', () => {
    function Twice() {
      const [version, setVersion] = useState('1')
      useEffect(() => {
        if (version === '2') setVersion('3')
      }, [version])
      return (
        <>
          <Form version={version} minutes="120" note={version} />
          <button onClick={() => setVersion('2')}>Change it</button>
        </>
      )
    }
    render(<Twice />)
    act(() => typeInto(screen.getByLabelText('Minutes'), '90'))
    fireEvent.click(screen.getByRole('button', { name: 'Change it' }))
    expect(screen.getByLabelText('Note')).toHaveValue('3')
    expect(screen.getByLabelText('Minutes')).toHaveValue('90')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('does not drop a save that was pressed the moment a change from elsewhere came on the screen', async () => {
    const onSave = vi.fn()
    const { rerender } = render(<Form version="1" minutes="120" onSave={onSave} />)
    act(() => typeInto(screen.getByLabelText('Minutes'), '90'))
    await act(async () => rerender(<Form version="2" minutes="120" note="from elsewhere" saveAsShown="2" onSave={onSave} />))
    expect(onSave.mock.calls.map(([v]) => v)).toEqual([{ minutes: '90', note: 'from elsewhere' }])
  })

  it('says what is wrong until it is put right, also when the record changes meanwhile', async () => {
    const { rerender } = render(<Form version="1" minutes="120" />)
    act(() => typeInto(screen.getByLabelText('Minutes'), 'a lot'))
    await act(async () => fireEvent.submit(document.querySelector('form')))
    expect(screen.getByText('Minutes: a number.')).toBeInTheDocument()
    rerender(<Form version="2" minutes="120" note="from elsewhere" />)
    expect(screen.getByText('Minutes: a number.')).toBeInTheDocument()
    await act(async () => typeInto(screen.getByLabelText('Minutes'), '90'))
    expect(screen.queryByText('Minutes: a number.')).toBeNull()
  })

  it('is clean again when the record comes to say what was typed', () => {
    const { rerender } = render(<Form version="1" minutes="120" />)
    act(() => typeInto(screen.getByLabelText('Minutes'), '90'))
    rerender(<Form version="2" minutes="90" />)
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    rerender(<Form version="3" minutes="60" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('60')
  })

  it('keeps what is typed the moment a save has ended', async () => {
    render(<Form version="1" minutes="120" />)
    act(() => typeInto(screen.getByLabelText('Minutes'), '90'))
    await act(async () => {
      await form.whileSaving({ minutes: '90', note: '' }, async () => {})
      typeInto(screen.getByLabelText('Minutes'), '95')
    })
    expect(screen.getByLabelText('Minutes')).toHaveValue('95')
    expect(form.getValues('minutes')).toBe('95')
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('keeps what was typed before the record changed, and it can still be saved', () => {
    const { rerender } = render(<Form version="1" minutes="120" />)
    act(() => typeInto(screen.getByLabelText('Minutes'), '90'))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    for (const version of ['2', '3']) {
      rerender(<Form version={version} minutes="120" note={`from elsewhere ${version}`} />)
      expect(screen.getByLabelText('Minutes')).toHaveValue('90')
      expect(screen.getByLabelText('Note')).toHaveValue(`from elsewhere ${version}`)
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    }
  })

  it('follows the record while nothing is typed, and shows another record as it is stored', () => {
    const { rerender } = render(<Form version="1" minutes="120" />)
    rerender(<Form version="2" minutes="60" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('60')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    rerender(<Form version="3" minutes="60" typeAt="3" />)
    rerender(<Form version="4" minutes="30" recordKey="two" />)
    expect(screen.getByLabelText('Minutes')).toHaveValue('30')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})
