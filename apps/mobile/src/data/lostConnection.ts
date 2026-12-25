import type { QueryClient } from '@tanstack/react-query'
import { AppError, toAppError } from '@lifetrack/data'
import { refusedByServer } from './savedCopy'

/** For what was only to be shown. The usual words for a lost connection say that nothing was saved, too. */
export const UNREACHABLE = new AppError("Can't reach the server. Check your internet connection.", { isNetwork: true })

/**
 * The error a screen should show in place of its rows. When a refresh fails for lack of a connection, the rows that are already there stay (the line at the
 * bottom says how old they are); an answer by the server that refuses the table is shown.
 */
export const errorToShow = (q: { data: unknown; error: unknown }): Error | null => {
  if (!q.error || (q.data !== undefined && !refusedByServer(q.error))) return null
  return toAppError(q.error).isNetwork ? UNREACHABLE : (q.error as Error)
}

/** The tables that could not be loaded or refreshed for lack of an answer, and are not being asked for right now. */
export const failedTables = (qc: QueryClient) =>
  qc.getQueryCache().findAll({ queryKey: ['table'], predicate: ({ state }) => !!state.error && !refusedByServer(state.error) && state.fetchStatus !== 'fetching' })
    .map((q) => q.queryKey)

/**
 * When the oldest rows were loaded that could not be refreshed since, null when everything in use is up to date. Only tables a screen is using count: the
 * others are not asked for again until their screen opens, so one that failed before its screen was closed would never be over.
 */
export function staleSince(qc: QueryClient): number | null {
  let oldest: number | null = null
  for (const query of qc.getQueryCache().getAll()) {
    const { queryKey, state } = query
    if (queryKey[0] !== 'table' || !state.error || state.data === undefined || !query.isActive() || refusedByServer(state.error)) continue
    if (oldest === null || state.dataUpdatedAt < oldest) oldest = state.dataUpdatedAt
  }
  return oldest
}
