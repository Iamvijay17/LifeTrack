import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useQueries } from '@tanstack/react-query'
import { listTable } from '../data/client'
import { FreshOnly } from '../data/freshOnly'
import { errorToShow } from '../data/lostConnection'
import { savedCopy } from '../data/savedCopyDevice'
import { sync } from '../data/syncDevice'
import { tableKey, type Row } from '../data/queryStore'
import type { RowOf, TableName } from '../data/rows'
import { redated, useDisplayVersion } from '../lib/displayPrefs'

/**
 * Load several tables at once. `data[table]` is always an array. `tables` must be a stable list per call site. Until the server has answered for a table, the
 * rows saved on this phone stand in for it and `unconfirmed` is true (see data/savedCopy.ts). Changes that wait for a connection are in the rows.
 */
export function useTables<T extends TableName>(...tables: T[]) {
  const results = useQueries({ queries: tables.map((t) => ({ queryKey: tableKey(t), queryFn: () => listTable(t) as Promise<Row[]> })) })
  // `data` keeps its identity until a table's rows actually change. Screens put it in useMemo dependencies (the dashboard's score and streaks are a
  // pass over every row), and a new object on every render made those recompute on each render, once per table arriving, on a slow CPU.
  const freshOnly = useContext(FreshOnly)
  useSyncExternalStore(savedCopy.subscribe, savedCopy.version)
  const copies = results.map((r, i) => (freshOnly || r.data !== undefined ? undefined : savedCopy.get(tables[i]!)))
  const missing = freshOnly ? '' : tables.filter((_, i) => results[i]!.data === undefined).join()
  useEffect(() => { if (missing) for (const t of missing.split(',')) savedCopy.want(t) }, [missing])
  useSyncExternalStore(sync.subscribeRows, sync.rowsVersion)
  useDisplayVersion()
  const rowsOf = results.map((r, i) => { const rows = r.data ?? copies[i]?.rows; return rows && redated(sync.overlay(tables[i]!, rows)) })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the rows themselves are the dependencies
  const data = useMemo(() => Object.fromEntries(tables.map((t, i) => [t, rowsOf[i] ?? EMPTY])) as unknown as { [K in T]: RowOf<K>[] }, rowsOf)
  return {
    data,
    loading: results.some((r, i) => r.isLoading && !copies[i]),
    refreshing: results.some((r) => r.isFetching && !r.isLoading),
    unconfirmed: copies.some(Boolean),
    error: results.map((r, i) => (copies[i] ? null : errorToShow(r))).find(Boolean) ?? null,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  }
}
const EMPTY: Row[] = []
