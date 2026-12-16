import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { listTable } from '../data/client'
import { tableKey, type Row } from '../data/queryStore'

/** Load several tables at once. `data[table]` is always an array. `tables` must be a stable list per call site. */
export function useTables<T extends string>(...tables: T[]) {
  const results = useQueries({ queries: tables.map((t) => ({ queryKey: tableKey(t), queryFn: () => listTable(t) as Promise<Row[]> })) })
  // `data` keeps its identity until a table's rows actually change. Screens put it in useMemo dependencies (the dashboard's score and streaks are a
  // pass over every row), and a new object on every render made those recompute on each render, once per table arriving, on a slow CPU.
  const rowsOf = results.map((r) => r.data)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the rows themselves are the dependencies
  const data = useMemo(() => Object.fromEntries(tables.map((t, i) => [t, rowsOf[i] ?? EMPTY])) as Record<T, any[]>, rowsOf)
  return {
    data,
    loading: results.some((r) => r.isLoading),
    refreshing: results.some((r) => r.isFetching && !r.isLoading),
    error: (results.find((r) => r.error)?.error as Error | undefined) ?? null,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  }
}
const EMPTY: Row[] = []
