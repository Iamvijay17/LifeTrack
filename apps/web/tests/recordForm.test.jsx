import { useEffect } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { useRecordForm } from '@/hooks/useRecordForm'

const schema = z.object({ minutes: z.string(), note: z.string() })
const typeInto = (input, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** `typeAt`: something is typed right after the form took over that version of the record, before React has drawn again (a slow phone). */
function Form({ version, minutes, note = '', recordKey = 'one', typeAt }) {
  const { register, formState } = useRecordForm({ schema, recordKey, version, valuesFor: () => ({ minutes, note }) })
  useEffect(() => {
    if (typeAt === version) typeInto(document.querySelector('[name=minutes]'), '90')
  }, [version, typeAt])
  return (
    <form>
      <input aria-label="Minutes" {...register('minutes')} />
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
