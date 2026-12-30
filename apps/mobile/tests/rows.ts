import { DEFAULTS } from '@lifetrack/constants/schema'
import type { RowOf, TableName } from '../src/data/rows'

const STAMP = '2026-12-01T00:00:00Z'
/** A row as the database would give it: the defaults of its table, with only what the test cares about said. */
export const rowOf = <T extends TableName>(table: T, over: Partial<RowOf<T>> = {}) =>
  ({ id: `${table}-1`, user_id: 'u', created_at: STAMP, updated_at: STAMP, ...(DEFAULTS as Partial<Record<TableName, object>>)[table], ...over }) as RowOf<T>
