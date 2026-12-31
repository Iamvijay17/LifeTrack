import { AppState } from 'react-native'
import { QueryClient, focusManager, isCancelledError, notifyManager } from '@tanstack/react-query'
import { createApi } from '@lifetrack/data'
import { createQueryStore, type DbAdapter, type Row } from './queryStore'
import { whileReachable } from './ask'
import { connection } from './connection'
import type { Api } from './apiTypes'
import { createDownloads } from './downloads'
import { inOneGo } from './inOneGo'
import type { TableStore } from './rows'
import { failedTables } from './lostConnection'
import { createTableLister, shouldRetry } from './missingTables'
import { createFirstLoad } from './savedCopy'
import { savedCopy } from './savedCopyDevice'
import { sync } from './syncDevice'
import { db } from '../lib/supabase'

notifyManager.setScheduler(inOneGo())

// A screen shows cached rows at once and re-pulls them in the background only if they are older than staleTime. Each re-pull is a whole-table download, so on
// a slow phone 30 s meant almost every screen visit started one. Realtime, the foreground catch-up and the app's own writes keep the cache current meanwhile.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, e) => !connection.isDown() && shouldRetry(n, e), staleTime: 120_000, refetchOnReconnect: true } },
})
// A table stays as long as the app runs: a page that was opened once can be opened again, and added to, when the connection has gone.
queryClient.setQueryDefaults(['table'], { gcTime: Infinity })

// React Native has no window focus: map "app foregrounded" to TanStack's focus so stale data refreshes on return.
AppState.addEventListener('change', (s) => {
  focusManager.setFocused(s === 'active')
  sync.setActive(s !== 'background')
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
const downloads = createDownloads()
const firstLoad = createFirstLoad(downloads.watched(lister), savedCopy)
/** Every table read goes through here (hooks and store alike): a table the database does not have is asked for once, not on every screen visit. */
export const listTable = Object.assign((table: string) => whileReachable(connection, firstLoad(table)), { missing: lister.missing })
const rows = createQueryStore({ ...(db as unknown as DbAdapter), list: listTable }, queryClient, savedCopy, sync, downloads)
sync.onConfirmed(rows.confirmed)
export const store = rows as TableStore
// The server answers again: what the screens could not load is asked for, without a tap.
connection.subscribe(() => { if (!connection.isDown()) for (const queryKey of failedTables(queryClient)) void queryClient.invalidateQueries({ queryKey }) })
/**
 * Shared multi-row operations (identical code runs on web). They look up the rows the person is acting on, so they see what the screen shows; those that run
 * by themselves (bills, reminders) load their table first, which waits for the server.
 */
export const api: Api = createApi({ ...rows, peek: rows.shown })
