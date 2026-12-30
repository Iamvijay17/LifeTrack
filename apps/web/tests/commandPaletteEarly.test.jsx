import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'

// What the palette lists is a file of its own. These are the moments before it has arrived: somebody is quicker than the connection.
let arrives
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  const here = new Promise((resolve) => (arrives = resolve))
  vi.doMock('@/features/command/PaletteResults', async (original) => {
    await here
    return original()
  })
  const { setUserId } = await import('@/services/session')
  const { QuickActionsProvider } = await import('@/features/quick/QuickActions')
  const { CommandCenterProvider } = await import('@/features/command/CommandCenter')
  const Where = () => <p data-testid="where">{useLocation().pathname}</p>
  setUserId('user-a')
  render(
    <MemoryRouter>
      <QuickActionsProvider>
        <CommandCenterProvider>
          <Where />
        </CommandCenterProvider>
      </QuickActionsProvider>
    </MemoryRouter>,
  )
}, 60_000)

const open = async () => {
  await userEvent.keyboard('{Control>}k{/Control}')
  return screen.findByRole('combobox', { name: 'Search everything' })
}

it('takes what is typed before the list is here, Enter included', async () => {
  const input = await open()
  expect(input).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  await userEvent.type(input, 'finance{Enter}')
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  arrives()
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/finance'))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('forgets that Enter when the palette is closed first', async () => {
  await userEvent.type(await open(), 'habits{Enter}')
  await userEvent.keyboard('{Escape}{Escape}') // clears the text, then closes
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.type(await open(), 'finance')
  arrives()
  expect(await screen.findByRole('option', { name: /Finance/ })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
})
