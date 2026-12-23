import type { QueryClient } from '@tanstack/react-query'
import { refusedByServer } from './savedCopy'

/**
 * The error a screen should show in place of its rows. When a refresh fails for lack of a connection, the rows that are already there stay (the line at the
 * bottom says how old they are); an answer by the server that refuses the table is shown.
 */
export const errorToShow = (q: { data: unknown; error: unknown }): Error | null =>
  q.error && (q.data === undefined || refusedByServer(q.error)) ? (q.error as Error) : null

/** When the oldest rows were loaded that could not be refreshed since, null when everything loaded is up to date. */
export function staleSince(qc: QueryClient): number | null {
  let oldest: number | null = null
  for (const { queryKey, state } of qc.getQueryCache().getAll()) {
    if (queryKey[0] !== 'table' || !state.error || state.data === undefined || refusedByServer(state.error)) continue
    if (oldest === null || state.dataUpdatedAt < oldest) oldest = state.dataUpdatedAt
  }
  return oldest
}
