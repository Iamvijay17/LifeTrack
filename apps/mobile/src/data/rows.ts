import type { Insert, Row as StoredRow, TableName, Update } from '@lifetrack/types'
import type { QueryStore } from './queryStore'

// What is in each table. The columns come from the shared schemas (@lifetrack/schemas, compared with the database's own columns by their drift test), so a
// wrong name or a wrong kind of value is found by `pnpm typecheck` and not on the phone.

export type { Insert, TableName, Update }
/** A row as the screens get it. One that waits for a connection has all its columns too: what the database will fill in is laid under it (layOver). */
export type RowOf<T extends TableName> = StoredRow<T>
/** Some of the columns of a table, for a function that reads no more than these. */
export type Cols<T extends TableName, K extends keyof RowOf<T>> = Pick<RowOf<T>, K>

type Loose = 'peek' | 'shown' | 'current' | 'insert' | 'update' | 'upsert' | 'patch' | 'patchGroup'
/** The store (queryStore.ts, which works the same for any table), told which table has which columns. */
export interface TableStore extends Omit<QueryStore, Loose> {
  peek<T extends TableName>(table: T): RowOf<T>[]
  shown<T extends TableName>(table: T): RowOf<T>[]
  current<T extends TableName>(table: T, row: RowOf<T>): Promise<RowOf<T>>
  insert<T extends TableName>(table: T, input: Insert<T> & { id?: string }, opts?: { copyOf?: string; today?: string }): Promise<RowOf<T>>
  update<T extends TableName>(table: T, id: string, patch: Update<T>): Promise<RowOf<T>>
  upsert<T extends TableName>(table: T, input: Update<T>, opts?: { onConflict?: string; ignoreDuplicates?: boolean }): Promise<RowOf<T>>
  patch<T extends TableName>(table: T, incoming: RowOf<T>[]): void
  patchGroup<T extends TableName>(table: T, drop: (r: RowOf<T>) => boolean, incoming: RowOf<T>[]): void
}
