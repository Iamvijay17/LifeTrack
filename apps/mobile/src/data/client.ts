import { AppState } from 'react-native'
import { QueryClient, focusManager, isCancelledError } from '@tanstack/react-query'
import { createApi } from '@lifetrack/data'
import { createQueryStore, type DbAdapter, type Row } from './queryStore'
import { createTableLister, shouldRetry } from './missingTables'
import { createFirstLoad } from './savedCopy'
import { savedCopy } from './savedCopyDevice'
import { db } from '../lib/supabase'

// A screen shows cached rows at once and re-pulls them in the background only if they are older than staleTime. Each re-pull is a whole-table download, so on
// a slow phone 30 s meant almost every screen visit started one. Realtime, the foreground catch-up and the app's own writes keep the cache current meanwhile.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, staleTime: 120_000, refetchOnReconnect: true } },
})

// React Native has no window focus: map "app foregrounded" to TanStack's focus so stale data refreshes on return.
AppState.addEventListener('change', (s) => {
  focusManager.setFocused(s === 'active')
  if (s === 'background') void savedCopy.flush() // the system may end the app while it is in the background
})

// The encrypted copy on this phone follows the cache: every table the server confirms is saved, and a copy on screen goes away once its table has arrived.
queryClient.getQueryCache().subscribe((e) => {
  const [kind, table] = e.query.queryKey as [string, string]
  if (kind !== 'table') return
  if (e.type === 'removed') return savedCopy.released(table)
  // An answer for a query that was cleared (signed out, locked) belongs to whoever was here before.
  if (e.type !== 'updated' || queryClient.getQueryCache().get(e.query.queryHash) !== e.query) return
  if (e.action.type === 'success') savedCopy.confirmed(table, e.query.state.data as Row[])
  else if (e.action.type === 'error' && !isCancelledError(e.action.error)) savedCopy.failed(table, e.action.error)
})

const lister = createTableLister<Row>((t) => (db as unknown as DbAdapter).list(t))
/** Every table read goes through here (hooks and store alike): a table the database does not have is asked for once, not on every screen visit. */
export const listTable = Object.assign(createFirstLoad(lister, savedCopy), { missing: lister.missing })
export const store = createQueryStore({ ...(db as unknown as DbAdapter), list: listTable }, queryClient, savedCopy)
/**
 * Shared multi-row operations (identical code runs on web). They look up the rows the person is acting on, so they see what the screen shows; those that run
 * by themselves (bills, reminders) load their table first, which waits for the server.
 */
export const api = createApi({ ...store, peek: store.shown })
