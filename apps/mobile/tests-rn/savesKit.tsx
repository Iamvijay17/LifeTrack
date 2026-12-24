// What the tests of saving share (healthSaves, foodSaves, moneySaves, jobSaves): a screen over the real store and a server that another device writes to.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { fill, pause, resetServer, server } from '@lifetrack/data/testing/tableServer'
import { queryClient, store } from '../src/data/client'
import { useTable } from '../src/data/useTable'
import { ThemeProvider } from '../src/providers/ThemeProvider'

export const TODAY = '2026-12-24'
export const YESTERDAY = '2026-12-23'

export const endClean = async () => { await cleanup(); queryClient.clear(); resetServer() }
export const row = (table: string, i = 0) => server.rows[table][i]
export const tap = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }))
/** The same, for a test that goes on while the save is on its way: the handler is called, because fireEvent waits for it. */
export const press = (name: string | RegExp) => act(async () => { (screen.getByRole('button', { name }) as any).props.onClick({ stopPropagation() {}, nativeEvent: {} }) })
export const type = (label: string | RegExp, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
export const value = (label: string | RegExp) => screen.queryByLabelText(label)?.props.value
/** A slow connection from now on, until the function it returns is awaited. */
export const slow = (what?: 'writes' | 'reads') => { const go = pause(what); return () => act(async () => { go() }) }
/** This phone hears of what another device saved in a table. */
export const heard = (table: string) => act(async () => { await store.refetch(table) })

const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: any) => <SafeAreaProvider initialMetrics={metrics}><QueryClientProvider client={queryClient}><ThemeProvider>{children}</ThemeProvider></QueryClientProvider></SafeAreaProvider>
type View = (rows: any[]) => React.ReactElement
/** Shows `view(rows of the table)` once the table has loaded. */
function From({ table, view }: { table: string; view: View }) {
  const { rows, loading } = useTable<any>(table)
  return loading ? null : view(rows)
}
/** `view` of a table's rows (or of nothing), inside what the app gives a screen. Waits for the field or button `ready`. */
export const open = async (tables: Record<string, object[]>, table: string | null, view: View, ready?: string | RegExp) => {
  fill(tables)
  const page = (v: View) => (table ? <From table={table} view={v} /> : v([]))
  const { rerender } = await render(page(view), { wrapper })
  if (ready) await screen.findByLabelText(ready)
  return { rerender: (v: View) => rerender(page(v)) }
}
