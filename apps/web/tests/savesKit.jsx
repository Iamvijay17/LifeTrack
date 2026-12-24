// What the tests of saving share (healthSaves, foodSaves, moneySaves, jobSaves): a page over the real store and a server that another device writes to.
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { fill, pause, resetServer, server } from '@lifetrack/data/testing/tableServer'
import { ConfirmProvider } from '@/components/shared/Confirm'
import * as store from '@/hooks/store'

export const TODAY = '2026-12-24'
export const YESTERDAY = '2026-12-23'

export const startEmpty = () => {
  store.resetStore()
  resetServer()
}
export const row = (table, i = 0) => server.rows[table][i]
export const click = (name) => userEvent.click(screen.getByRole('button', { name }))
export const type = async (label, text) => {
  const box = screen.getByLabelText(label)
  await userEvent.clear(box)
  await userEvent.type(box, text)
}
/** A slow connection from now on, until the function it returns is awaited. */
export const slow = (what) => {
  const go = pause(what)
  return () => act(async () => go())
}

/** Shows `view(rows of the table)` once the table has loaded. */
function From({ table, view }) {
  const { rows, loading } = store.useTable(table)
  return loading ? null : view(rows)
}
/** `view` of a table's rows (or of nothing), inside what a page gives it: main.jsx has useTransitions off too. Waits for the button `ready`. */
export const open = async (tables, table, view, ready, at = '/') => {
  fill(tables)
  const page = (v) => (
    <MemoryRouter initialEntries={[at]} useTransitions={false}>
      <ConfirmProvider>{table ? <From table={table} view={v} /> : v()}</ConfirmProvider>
    </MemoryRouter>
  )
  const { rerender } = render(page(view))
  if (ready) await screen.findByRole('button', { name: ready })
  return { rerender: (v) => rerender(page(v)) }
}
