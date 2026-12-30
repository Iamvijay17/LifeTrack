import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { redated, useDisplayVersion } from '../lib/displayPrefs'
import { useListMotion } from '../ui/motion'
import { listTable } from './client'
import { FreshOnly } from './freshOnly'
import { errorToShow } from './lostConnection'
import { tableKey, type Row } from './queryStore'
import type { RowOf, TableName } from './rows'
import { savedCopy } from './savedCopyDevice'
import { sync } from './syncDevice'

/**
 * Live rows of a table (RLS limits them to the signed-in user). Until the server has answered these are the rows saved on this phone, if there are any:
 * `unconfirmed` is then true. Show them; do not let anything act on them by itself (see FreshOnly). Changes that wait for a connection are in the rows.
 */
export function useTable<T extends TableName>(table: T) {
  const q = useQuery({ queryKey: tableKey(table), queryFn: () => listTable(table) as Promise<RowOf<T>[]> })
  const freshOnly = useContext(FreshOnly)
  const saved = useSyncExternalStore(savedCopy.subscribe, useCallback(() => (freshOnly ? undefined : savedCopy.get(table)), [table, freshOnly]))
  const missing = !freshOnly && q.data === undefined
  useEffect(() => { if (missing) savedCopy.want(table) }, [missing, table])
  const copy = q.data === undefined ? saved : undefined
  useSyncExternalStore(sync.subscribeRows, () => sync.waitingFor(table))
  useDisplayVersion()
  const known = q.data ?? copy?.rows
  const rows = redated((known ? sync.overlay(table, known as Row[]) : EMPTY) as RowOf<T>[])
  useListMotion(q.data === undefined && !copy ? undefined : rows.length)
  return { rows, loading: q.isLoading && !copy, error: copy ? null : errorToShow(q), refetch: q.refetch, fetching: q.isFetching, unconfirmed: !!copy }
}
const EMPTY: never[] = []
