import { IMPORT_TYPES, importFrom, planImport, rememberImported } from '@lifetrack/core/healthImport'
import { addDays, eachDay, todayStr, zonedToMs } from '@lifetrack/utils'
import type { RowOf } from '../../data/rows'

// Reads steps, sleep and weight from Health Connect into the account. Read-only: nothing is ever written to Health Connect. What may be written into
// LifeTrack is decided in @lifetrack/core/healthImport (and again by the database); this file does the reading, the timing and the connection state.

export type ImportType = 'steps' | 'sleep' | 'weight'
type RecordType = 'Steps' | 'SleepSession' | 'Weight'
export type Availability = 'available' | 'install' | 'unsupported'
/** What Health Connect gives back, as far as it is used here. `metadata` and the rest are checked where they are read: other apps write these records. */
export interface SleepRecord { metadata?: { id?: string; dataOrigin?: string }; startTime: string; endTime: string; stages?: unknown[] }
export interface WeightRecord { time: string; weight?: { inKilograms: number } }
export interface Records { SleepSession: SleepRecord; Weight: WeightRecord }
export interface Page<R> { records: R[]; pageToken?: string }

/** The part of the native library this feature uses (see native.ts). */
export interface HealthConnectNative {
  availability(): Promise<Availability>
  initialize(): Promise<void>
  /** Record types this app may read now. */
  granted(): Promise<string[]>
  request(recordTypes: RecordType[]): Promise<void>
  revoke(): Promise<void>
  steps(startMs: number, endMs: number): Promise<number>
  read<T extends keyof Records>(recordType: T, startMs: number, endMs: number, pageToken?: string): Promise<Page<Records[T]>>
  openSettings(): void
  openStore(): Promise<void>
}

export interface Counts { steps: number; sleep: number; weight: number; naps: number }
export interface LastSync { at: string; counts: Counts; kept: { date: string; field: ImportType }[] }
/** Kept on this phone, per account. Dates, record ids and counts only: no steps, sleep or weight values. */
interface Saved {
  connected: boolean
  last: LastSync | null
  /** The day of the last successful sync per type; a type allowed later still gets its own first import. */
  syncedOn: Partial<Record<ImportType, string>>
  seen: { days: Record<string, string[]>; naps: Record<string, string> }
}
export interface Status { availability: Availability; connected: boolean; granted: ImportType[]; last: LastSync | null }
export type SyncResult =
  | { status: 'done'; last: LastSync }
  | { status: 'skipped'; reason: 'not_connected' | 'recent' | 'locked' | 'unavailable' | 'no_permission' | 'signed_out' }

export interface Deps {
  native: HealthConnectNative
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> }
  store: { refetch(t: string): Promise<void>; peek(t: 'health_logs'): RowOf<'health_logs'>[]; peek(t: 'sleep_sessions'): RowOf<'sleep_sessions'>[] }
  importHealth(days: object[], sessions: { save: object[]; remove: string[] }): Promise<unknown>
  now?: () => number
}
/** Who is syncing. `active` is asked again right before writing: the person may have signed out, or the app may have locked, while the phone was reading. */
export interface Account { userId: string; tz: string; active(): 'ok' | 'locked' | 'signed_out' }

/** An automatic sync is skipped when the last one is more recent than this. */
export const AUTO_SYNC_GAP_MS = 30 * 60_000
const TYPES = IMPORT_TYPES as { key: ImportType; recordType: RecordType }[]
const DAY_MS = 86_400_000
const EMPTY: Saved = { connected: false, last: null, syncedOn: {}, seen: { days: {}, naps: {} } }
const keyOf = (userId: string) => `lifetrack:healthconnect:${userId}`

/** Plain words for what Health Connect refuses, or null for any other error. */
export function healthConnectMessage(e: unknown): string | null {
  switch ((e as { code?: string } | null)?.code) {
    case 'RATE_LIMIT_EXCEEDED': return 'Health Connect is busy with too many requests. Try again in a few minutes.'
    case 'DATA_SYNC_IN_PROGRESS': return 'Health Connect is updating its own data. Try again in a few minutes.'
    case 'PERMISSION_ERROR': return 'Health Connect no longer lets LifeTrack read this data. Allow it again and sync.'
    case 'SERVICE_UNAVAILABLE': case 'IO_EXCEPTION': case 'INTERNAL_ERROR': case 'UNDERLYING_ERROR': return 'Health Connect did not answer. Try again in a moment.'
    default: return null
  }
}

export function createHealthConnect({ native, storage, store, importHealth, now = Date.now }: Deps) {
  const listeners = new Set<() => void>()
  let running: { userId: string; done: Promise<SyncResult> } | null = null

  async function load(userId: string): Promise<Saved> {
    try { return { ...EMPTY, ...JSON.parse((await storage.getItem(keyOf(userId))) ?? '{}') } } catch { return EMPTY }
  }
  async function save(userId: string, next: Saved) {
    await storage.setItem(keyOf(userId), JSON.stringify(next))
    listeners.forEach((l) => l())
  }
  const allowed = async (): Promise<ImportType[]> => {
    await native.initialize()
    const granted = await native.granted()
    return TYPES.filter((t) => granted.includes(t.recordType)).map((t) => t.key)
  }

  async function readAll<T extends keyof Records>(recordType: T, startMs: number, endMs: number) {
    const out: Records[T][] = []
    let token: string | undefined
    do {
      const page = await native.read(recordType, startMs, endMs, token)
      out.push(...page.records)
      token = page.pageToken || undefined
    } while (token)
    return out
  }
  const reader = {
    async steps(from: string, today: string, tz: string, nowMs: number) {
      const out: { date: string; count: number }[] = []
      // Each day is its own request with exact limits, so days follow the account's time zone and a 23 or 25 hour day is still one day.
      for (const date of eachDay(from, today)) out.push({ date, count: await native.steps(zonedToMs(date, '00:00', tz), Math.min(nowMs, zonedToMs(addDays(date, 1), '00:00', tz))) })
      return out
    },
    // One day earlier, so the whole of a sleep that ended on the first day is there, and every app's version of it.
    sleep: async (from: string, _today: string, tz: string, nowMs: number) =>
      (await readAll('SleepSession', zonedToMs(from, '00:00', tz) - DAY_MS, nowMs)).map((r) => ({
        id: r.metadata?.id, source: r.metadata?.dataOrigin ?? '', start: Date.parse(r.startTime), end: Date.parse(r.endTime), stages: r.stages?.length ?? 0,
      })).filter((r) => r.end <= nowMs),
    weight: async (from: string, _today: string, tz: string, nowMs: number) =>
      (await readAll('Weight', zonedToMs(from, '00:00', tz), nowMs)).map((r) => ({ time: Date.parse(r.time), kg: r.weight?.inKilograms })),
  }

  async function run(account: Account, force: boolean): Promise<SyncResult> {
    const { userId, tz } = account
    const saved = await load(userId)
    if (!saved.connected) return { status: 'skipped', reason: 'not_connected' }
    const age = saved.last ? now() - Date.parse(saved.last.at) : Infinity
    if (!force && age >= 0 && age < AUTO_SYNC_GAP_MS) return { status: 'skipped', reason: 'recent' }
    const blocked = () => { const a = account.active(); return a === 'ok' ? null : ({ status: 'skipped', reason: a } as const) }
    const early = blocked()
    if (early) return early
    if ((await native.availability()) !== 'available') return { status: 'skipped', reason: 'unavailable' }
    const types = await allowed()
    if (!types.length) return { status: 'skipped', reason: 'no_permission' }

    const nowMs = now()
    const today = todayStr(tz, new Date(nowMs))
    const from = Object.fromEntries(TYPES.map(({ key }) => [key, importFrom(today, saved.syncedOn[key] ?? null)])) as Record<ImportType, string>
    const read: Partial<Record<ImportType, object[]>> = {}
    for (const key of types) {
      // Taken back between the check and the read: the other types still go on.
      try { read[key] = await reader[key](from[key], today, tz, nowMs) } catch (e) { if ((e as { code?: string })?.code !== 'PERMISSION_ERROR') throw e }
    }
    if (!Object.keys(read).length) return { status: 'skipped', reason: 'no_permission' }

    // Fresh rows: the plan needs to know what the person typed, changed or deleted on any device. Failing here (offline) means nothing is written.
    await Promise.all([store.refetch('health_logs'), store.refetch('sleep_sessions')])
    const late = blocked()
    if (late) return late
    const plan = planImport({ today, tz, from, read, logs: store.peek('health_logs'), sessions: store.peek('sleep_sessions'), seen: saved.seen })
    if (plan.days.length || plan.sessions.save.length || plan.sessions.remove.length) await importHealth(plan.days, plan.sessions)

    const last: LastSync = { at: new Date(nowMs).toISOString(), counts: plan.counts, kept: plan.kept as LastSync['kept'] }
    const seen = rememberImported(saved.seen, { logs: store.peek('health_logs'), sessions: store.peek('sleep_sessions'), today }) as Saved['seen']
    // Disconnected while this was running: do not switch it back on.
    if ((await load(userId)).connected) await save(userId, { connected: true, last, seen, syncedOn: { ...saved.syncedOn, ...Object.fromEntries(Object.keys(read).map((k) => [k, today])) } })
    return { status: 'done', last }
  }

  const service = {
    async status(userId: string): Promise<Status> {
      const [availability, saved] = await Promise.all([native.availability().catch((): Availability => 'unsupported'), load(userId)])
      const granted = availability === 'available' ? await allowed().catch(() => []) : []
      return { availability, connected: saved.connected, granted, last: saved.last }
    },
    isConnected: async (userId: string) => (await load(userId)).connected,
    /** Asks for the missing permissions and connects if at least one type is allowed. Android stops showing its dialog after two refusals. */
    async connect(userId: string): Promise<ImportType[]> {
      await native.initialize()
      await native.request(TYPES.map((t) => t.recordType))
      const granted = await allowed()
      if (granted.length) await save(userId, { ...(await load(userId)), connected: true })
      return granted
    },
    /** Stops importing, gives the permissions back and forgets what was imported (so connecting again starts fresh). Imported values stay in LifeTrack. */
    async disconnect(userId: string) {
      await save(userId, EMPTY)
      await native.initialize().then(() => native.revoke()).catch(() => {})
    },
    /**
     * One sync at a time per account; a second request joins the one that is running. Someone who asked for it by hand still gets an import when the one
     * they joined was an automatic one that found the last import too recent.
     */
    async sync(account: Account, { force = false } = {}): Promise<SyncResult> {
      while (running) {
        const current = running
        if (current.userId === account.userId) {
          const result = await current.done
          if (!force || result.status !== 'skipped' || result.reason !== 'recent') return result
        } else await current.done.catch(() => {})
      }
      const mine = { userId: account.userId, done: run(account, force) }
      running = mine
      try { return await mine.done } finally { if (running === mine) running = null }
    },
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } },
    openSettings: () => native.openSettings(),
    openStore: () => native.openStore(),
  }
  return service
}
export type HealthConnect = ReturnType<typeof createHealthConnect>
