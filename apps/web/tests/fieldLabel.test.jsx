import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Field, Input, Select } from '@/components/ui/form'

describe('Field label', () => {
  it.each([
    [
      'select',
      <Select key="s">
        <option value="a">A</option>
      </Select>,
    ],
    ['date', <Input key="d" type="date" />],
    ['time', <Input key="t" type="time" />],
  ])('focuses a %s picker without opening it', async (_, control) => {
    const user = userEvent.setup()
    render(<Field label="Pick">{control}</Field>)
    const button = screen.getByLabelText('Pick')
    await user.click(screen.getByText('Pick'))
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
  })

  it('still focuses a text input', async () => {
    const user = userEvent.setup()
    render(
      <Field label="Name">
        <Input />
      </Field>,
    )
    await user.click(screen.getByText('Name'))
    expect(screen.getByLabelText('Name')).toHaveFocus()
  })
})
