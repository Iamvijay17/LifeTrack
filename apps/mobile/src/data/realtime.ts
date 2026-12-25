// Keeps the in-memory cache in step with other devices. Pure (no React, no React Native) so the timing rules are unit-tested.
//
// What this does differently from "subscribe at mount, refetch on every event and every connect":
//  - it waits a few seconds before the first connection, so the websocket and its ~100 table bindings do not compete with the first screen's data;
//  - a burst of events for one table (a batch insert, or the echo of this phone's own write) is one refetch, not one per event;
//  - the connect, the foreground and TanStack's focus refetch all want "catch up" at the same moment: tables fetched a moment ago are skipped;
//  - a channel the server keeps refusing is given up on (until the next foreground, or until the connection is back) instead of being retried for ever with
//    the full payload.

export interface RealtimeStore {
  invalidate(table: string): unknown
  refetchLoaded(maxAgeMs?: number): unknown
}
export interface RealtimeDb {
  subscribe(onChange: (table: string) => void, onStatus: (status: string) => void, opts: { tables: string[] }): () => void
}
export interface RealtimeDeps {
  db: RealtimeDb
  store: RealtimeStore
  /** Tables to watch (the ones this app reads). */
  tables: readonly string[]
  /** Tables the database is known not to have: asking the server to watch them can fail the whole channel. */
  missing?: () => string[]
  timing?: Partial<typeof REALTIME_DEFAULTS>
}

export const REALTIME_DEFAULTS = { firstConnectDelayMs: 4000, debounceMs: 800, freshMs: 20_000, maxFailures: 3 }

export function createRealtime(deps: RealtimeDeps) {
  const o = { ...REALTIME_DEFAULTS, ...deps.timing }
  let off: (() => void) | undefined
  let connectTimer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let first = true
  let running = false
  const pending = new Map<string, ReturnType<typeof setTimeout>>()

  const onChange = (table: string) => {
    if (pending.has(table)) return
    pending.set(table, setTimeout(() => { pending.delete(table); deps.store.invalidate(table) }, o.debounceMs))
  }
  const onStatus = (status: string) => {
    if (status === 'SUBSCRIBED') { failures = 0; deps.store.refetchLoaded(o.freshMs) }
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      // supabase-js reconnects by itself, each time with every binding. After a few refusals stop: the next foreground or connection tries again.
      if (++failures >= o.maxFailures) { off?.(); off = undefined }
    }
  }
  const connect = () => {
    off?.()
    const skip = new Set(deps.missing?.() ?? [])
    off = deps.db.subscribe(onChange, onStatus, { tables: deps.tables.filter((t) => !skip.has(t)) })
  }
  const disconnect = () => {
    if (connectTimer) clearTimeout(connectTimer)
    connectTimer = undefined
    off?.(); off = undefined
    for (const t of pending.values()) clearTimeout(t)
    pending.clear()
  }

  return {
    /** The app is in the foreground. The first time, the connection is delayed; coming back from the background it is not (the person is waiting). */
    start() {
      if (running) return
      running = true
      failures = 0
      if (first) {
        first = false
        connectTimer = setTimeout(() => { connectTimer = undefined; if (running) connect() }, o.firstConnectDelayMs)
      } else {
        connect()
        deps.store.refetchLoaded(o.freshMs) // events were missed while the socket was suspended
      }
    },
    /** The server can be reached again: a channel that was given up on meanwhile is opened anew. */
    reconnect() {
      if (!running || off || connectTimer) return
      failures = 0
      connect()
    },
    /** Sockets are suspended in the background. */
    stop() { running = false; disconnect() },
  }
}
export type Realtime = ReturnType<typeof createRealtime>
