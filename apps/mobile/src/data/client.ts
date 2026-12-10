import { AppState } from 'react-native'
import { QueryClient, focusManager } from '@tanstack/react-query'
import { createApi } from '@lifetrack/data'
import { createQueryStore, type DbAdapter, type Row } from './queryStore'
import { createTableLister, shouldRetry } from './missingTables'
import { db } from '../lib/supabase'

// A screen shows cached rows at once and re-pulls them in the background only if they are older than staleTime. Each re-pull is a whole-table download, so on
// a slow phone 30 s meant almost every screen visit started one. Realtime, the foreground catch-up and the app's own writes keep the cache current meanwhile.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, staleTime: 120_000, refetchOnReconnect: true } },
})

// React Native has no window focus: map "app foregrounded" to TanStack's focus so stale data refreshes on return.
AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'))

/** Every table read goes through here (hooks and store alike): a table the database does not have is asked for once, not on every screen visit. */
export const listTable = createTableLister<Row>((t) => (db as unknown as DbAdapter).list(t))
export const store = createQueryStore({ ...(db as unknown as DbAdapter), list: listTable }, queryClient)
/** Shared multi-row operations (identical code runs on web). */
export const api = createApi(store)
