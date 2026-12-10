// Some databases are behind on migrations, so a table the app reads may not exist yet. Asking for it again and again is pure waste on a slow phone
// (every screen visit, every refocus, plus an automatic retry, each a full round trip that can only fail the same way). So the first "table not found"
// answer is remembered for a while: later asks fail at once, with the same error, without touching the network.

/** PostgREST's "table not in the schema cache" (PGRST205) and Postgres's "relation does not exist" (42P01). */
export const isMissingTable = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'PGRST205' || code === '42P01'
}

/** How long a "missing" answer is believed. Long enough to stop the repeats, short enough that a migration run meanwhile is noticed without reinstalling. */
export const RECHECK_MS = 10 * 60_000

/** TanStack Query retry rule: one retry for a flaky network, none for an answer that cannot change. */
export const shouldRetry = (failureCount: number, error: unknown): boolean => failureCount < 1 && !isMissingTable(error)

export function createTableLister<R>(list: (table: string) => Promise<R[]>, now: () => number = Date.now) {
  const missing = new Map<string, { error: unknown; at: number }>()
  const lister = async (table: string): Promise<R[]> => {
    const known = missing.get(table)
    if (known && now() - known.at < RECHECK_MS) throw known.error
    try {
      const rows = await list(table)
      missing.delete(table)
      return rows
    } catch (e) {
      if (isMissingTable(e)) missing.set(table, { error: e, at: now() })
      throw e
    }
  }
  /** The tables currently believed missing (so realtime does not ask the server to watch what is not there). */
  lister.missing = (): string[] => [...missing].filter(([, m]) => now() - m.at < RECHECK_MS).map(([t]) => t)
  return lister
}
