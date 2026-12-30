// The Android home screen widget's behaviour: what it may show, what a tap does, and when it is redrawn. Every device dependency is injected (no Expo
// imports here), so the rules are unit-tested without a phone. The wiring is in ./index.ts, the picture in ./TodayWidget.tsx.
//
// Privacy. A widget sits on the home screen, outside the lock screen this app draws, and Android redraws it only when code runs: nothing would hide it at the
// moment the app's auto-lock time runs out. So while an app lock or module lock is switched on, the widget shows nothing and writes nothing, even while
// the app happens to be unlocked. Every redraw and every tap asks the server first (security_state); without an answer nothing is written.
import { QueryClient } from '@tanstack/react-query'
import { createApi } from '@lifetrack/data'
import { dateStrInTz, timeStrInTz } from '@lifetrack/utils'
import { createQueryStore, tableKey, type DbAdapter, type Row } from '../../data/queryStore'
import { isMissingTable } from '../../data/missingTables'
import { WATER_STEP_ML, WIDGET_TABLES, applyAction, buildSnapshot, settingsOf, type WidgetAction, type WidgetRows, type WidgetSnapshot } from './snapshot'
import type { Api } from '../../data/apiTypes'
import type { RowOf, TableName } from '../../data/rows'

/** A short line at the bottom of the widget. */
export type WidgetNote = 'saving' | 'offline' | 'offline-not-saved' | 'unconfirmed' | 'failed' | 'new-day'
export type WidgetState =
  | { kind: 'loading' | 'signed-out' | 'locked' | 'unavailable' }
  /** `claim` names this drawing, so one drawing's "+250 ml" button counts once however often Android delivers the tap. */
  | { kind: 'ready'; snapshot: WidgetSnapshot; note: WidgetNote | null; claim: string }

export interface WidgetDeps {
  db: DbAdapter
  /** Who is signed in on this phone, or null. Throws when that cannot be told (an expired token and no network). */
  userId: () => Promise<string | null>
  /** The server's security_state(). */
  lockState: () => Promise<{ appLockEnabled: boolean; locked: boolean }>
  isNotInstalled: (e: unknown) => boolean
  isSessionEnded: (e: unknown) => boolean
  /** Encrypted: a snapshot holds task and habit names. */
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> }
  /** Is at least one widget on the home screen? */
  placed: () => Promise<boolean>
  draw: (state: WidgetState) => Promise<void>
  /** Tables the widget wrote to, so the open app reloads them. */
  changed: (tables: string[]) => void
  now?: () => number
  timeouts?: Partial<typeof TIMEOUTS>
}

const SNAPSHOT_KEY = 'lifetrack-widget'
const CLAIMS_KEY = 'lifetrack-widget-claims'
/** Android stops the background task after 30 seconds; these add up to less, so the widget always gets to say what happened. */
const TIMEOUTS = { gate: 6_000, write: 9_000, load: 9_000 }
/** A periodic update downloads everything again only when the last download is older than this; the lock check runs every time. */
export const SNAPSHOT_MAX_AGE_MS = 2 * 60 * 60_000
/** Taps close together reuse the rows already downloaded. */
const ROWS_MAX_AGE_MS = 60_000

interface Stored { userId: string; at: number; snapshot: WidgetSnapshot }
type Gate = { kind: 'ok'; userId: string } | { kind: 'signed-out' | 'locked' | 'offline' }
class TimeoutError extends Error {}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout> | undefined
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new TimeoutError('timed out')), ms) })]).finally(() => clearTimeout(t))
}

export function createWidgetService(d: WidgetDeps) {
  const now = d.now ?? Date.now
  const wait = { ...TIMEOUTS, ...d.timeouts }
  // The widget's own rows, apart from the app's cache: that one is emptied when the app locks or the user changes, which must not look like "nothing planned".
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, networkMode: 'always' } } })
  const store = createQueryStore(d.db, qc)
  const api: Api = createApi(store as never)

  /** Changes when the widget is blanked: work started before that must not draw or keep anything afterwards. */
  let epoch = 0
  let draws = 0
  // One thing at a time: a second tap waits for the first.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run }
  // Storage has its own queue, because blanking does not wait for the work in progress.
  let disk: Promise<unknown> = Promise.resolve()
  const onDisk = <T,>(fn: () => Promise<T>): Promise<T> => { const run = disk.then(fn, fn); disk = run.catch(() => {}); return run }

  /** The last snapshot, if it is this person's. Offline nobody can say who is signed in; signing out deletes it, so what is there is theirs (`null` skips the check). */
  const readStored = async (userId: string | null): Promise<Stored | null> => {
    try {
      const s = JSON.parse((await onDisk(() => d.storage.getItem(SNAPSHOT_KEY))) ?? 'null') as Stored | null
      return s && (userId === null || s.userId === userId) && Array.isArray(s.snapshot?.items) ? s : null
    } catch { return null }
  }
  const save = (mine: number, stored: Stored) => onDisk(async () => { if (mine === epoch) await d.storage.setItem(SNAPSHOT_KEY, JSON.stringify(stored)) }).catch(() => {})
  const forget = () => { qc.clear(); return onDisk(() => d.storage.removeItem(SNAPSHOT_KEY)).catch(() => {}) }

  const show = async (mine: number, snapshot: WidgetSnapshot, note: WidgetNote | null = null) => {
    if (mine === epoch) await d.draw({ kind: 'ready', snapshot, note, claim: `${now()}-${++draws}` })
  }
  const isToday = (s: WidgetSnapshot) => s.today === dateStrInTz(now(), s.tz)
  /** No fresh data to be had: the last snapshot if it is still about today, else a plain "can't update". Yesterday's list is never passed off as today's. */
  const showLast = async (mine: number, last: WidgetSnapshot | null, note: WidgetNote) => {
    if (last && isToday(last)) await show(mine, last, note)
    else if (mine === epoch) await d.draw({ kind: 'unavailable' })
  }

  async function gate(): Promise<Gate> {
    try {
      return await withTimeout((async (): Promise<Gate> => {
        const userId = await d.userId()
        if (!userId) return { kind: 'signed-out' }
        try {
          const s = await d.lockState()
          return s.appLockEnabled || s.locked ? { kind: 'locked' } : { kind: 'ok', userId }
        } catch (e) {
          if (d.isNotInstalled(e)) return { kind: 'ok', userId } // a database without the app lock
          if (d.isSessionEnded(e)) return { kind: 'signed-out' }
          return { kind: 'offline' }
        }
      })(), wait.gate)
    } catch { return { kind: 'offline' } }
  }

  /** Blank the widget now, without waiting for anything in progress, and forget what it knew. */
  const hide = async (kind: 'signed-out' | 'locked') => {
    epoch++
    const forgotten = forget()
    if (await d.placed()) await d.draw({ kind })
    await forgotten
  }

  /** What to show when the gate did not open. */
  const refuse = async (mine: number, kind: 'signed-out' | 'locked' | 'offline', note: WidgetNote) => {
    if (kind !== 'offline') return hide(kind)
    await showLast(mine, (await readStored(null))?.snapshot ?? null, note)
  }

  const loadTable = async <T extends TableName>(t: T, maxAgeMs: number): Promise<RowOf<T>[]> => {
    try { return (await qc.fetchQuery({ queryKey: tableKey(t), queryFn: () => d.db.list(t), staleTime: maxAgeMs })) as RowOf<T>[] }
    catch (e) { if (isMissingTable(e)) return []; throw e } // a database that is behind on migrations: the feature is simply empty
  }
  const collect = async (userId: string, maxAgeMs: number): Promise<Stored> => {
    const rows = await withTimeout(Promise.all(WIDGET_TABLES.map((t) => loadTable(t, maxAgeMs))), wait.load)
    return { userId, at: now(), snapshot: buildSnapshot(Object.fromEntries(WIDGET_TABLES.map((t, i) => [t, rows[i]])) as unknown as WidgetRows, now()) }
  }
  /** Download (or reuse rows younger than `maxAgeMs`), draw and keep. Falls back to the last snapshot when the server cannot be reached. */
  const update = async (mine: number, userId: string, maxAgeMs: number, last: WidgetSnapshot | null, note: WidgetNote | null = null) => {
    try {
      const fresh = await collect(userId, maxAgeMs)
      await save(mine, fresh)
      await show(mine, fresh.snapshot, note)
    } catch { await showLast(mine, last, note ?? 'offline') }
    if (mine !== epoch) qc.clear() // blanked meanwhile: what was just downloaded goes too
  }

  /**
   * Redraw. By default the last snapshot is reused while it is recent and still about today; `force` downloads again.
   * `peek` hands over rows the open app already has, so the widget does not download them a second time.
   */
  const refresh = ({ force = false, peek }: { force?: boolean; peek?: (table: string) => Row[] | undefined } = {}, mine = epoch) => serial(async () => {
    if (mine !== epoch || !(await d.placed())) return
    const g = await gate()
    if (mine !== epoch) return
    if (g.kind !== 'ok') return refuse(mine, g.kind, 'offline')
    const last = await readStored(g.userId)
    if (!force && last && isToday(last.snapshot) && now() - last.at < SNAPSHOT_MAX_AGE_MS) return show(mine, last.snapshot)
    qc.clear()
    for (const t of peek ? WIDGET_TABLES : []) { const rows = peek!(t); if (rows) qc.setQueryData(tableKey(t), rows) }
    await update(mine, g.userId, ROWS_MAX_AGE_MS, last?.snapshot ?? null)
  })

  /** True the first time a drawing's "+250 ml" is tapped. Android can run the same background job again after stopping it halfway. */
  const claimOnce = (claim: string) => onDisk(async () => {
    let seen: string[] = []
    try { seen = JSON.parse((await d.storage.getItem(CLAIMS_KEY)) ?? '[]') } catch { /* start again */ }
    if (seen.includes(claim)) return false
    await d.storage.setItem(CLAIMS_KEY, JSON.stringify([...seen, claim].slice(-20)))
    return true
  })

  /** Saves one tap through the same operations the screens use. Returns the tables that changed (none when it was already so), or 'new-day'. */
  const write = async (a: WidgetAction): Promise<string[] | 'new-day'> => {
    const tz = settingsOf(await loadTable('user_settings', ROWS_MAX_AGE_MS)).timezone
    const today = dateStrInTz(now(), tz)
    if (a.type === 'water') {
      // The table must be loaded for the new entry to be added to it.
      await Promise.all([loadTable('water_logs', ROWS_MAX_AGE_MS), loadTable('health_logs', ROWS_MAX_AGE_MS)])
      try { await api.logWater(today, WATER_STEP_ML, timeStrInTz(now(), tz)) }
      catch (e) {
        const code = (e as { code?: string })?.code
        if (code !== 'PGRST202' && code !== '42883') throw e
        await api.addWater(today, WATER_STEP_ML) // a database without migration 0009 keeps only the day's total
      }
      return ['water_logs', 'health_logs']
    }
    if (a.kind === 'task') {
      const task = (await loadTable('tasks', 0)).find((t) => t.id === a.id)
      const open = task?.status === 'pending' || task?.status === 'in_progress'
      if (!task || (a.done ? !open : task.status !== 'done')) return [] // already so, or removed or cancelled elsewhere
      await api.setTaskStatus(task, a.done ? 'done' : 'pending', today)
      return ['tasks']
    }
    if (a.date !== today) return 'new-day' // the widget still showed yesterday: a check-in must not land on the wrong day
    const log = (await loadTable('habit_logs', 0)).find((l) => l.habit_id === a.id && l.log_date === today)
    if (a.done === (log?.status === 'done') || (!a.done && !log)) return []
    if (!a.done && log?.status !== 'done') return []
    await api.setHabitStatus(a.id, today, a.done ? 'done' : null)
    return ['habit_logs']
  }

  /** A tap on a tick circle or on "+250 ml". `mine` is taken when the tap arrives, not when its turn comes: a tap from before a sign-out or lock is dropped. */
  const act = (a: WidgetAction, mine = epoch) => serial(async () => {
    if (mine !== epoch) return
    const g = await gate()
    if (mine !== epoch) return
    if (g.kind !== 'ok') return refuse(mine, g.kind, 'offline-not-saved')
    const stored = await readStored(g.userId)
    const last = stored?.snapshot ?? null
    if (a.type === 'water' && !(await claimOnce(a.claim))) return update(mine, g.userId, ROWS_MAX_AGE_MS, last)
    const next = last && isToday(last) ? applyAction(last, a) : last
    if (next && isToday(next)) await show(mine, next, 'saving')
    if (mine !== epoch) return // signed out or locked while the tap was waiting: nothing is written
    let changed: string[] | 'new-day'
    try { changed = await withTimeout(write(a), wait.write) }
    catch (e) {
      const note: WidgetNote = e instanceof TimeoutError ? 'unconfirmed' : (e as { isNetwork?: boolean })?.isNetwork ? 'offline-not-saved' : 'failed'
      qc.clear() // show what the server really has
      if (note === 'failed') {
        const again = await gate() // refused because a lock was switched on just now?
        if (again.kind !== 'ok' && again.kind !== 'offline') return hide(again.kind)
      }
      return update(mine, g.userId, 0, last, note)
    }
    if (changed === 'new-day') { qc.clear(); return update(mine, g.userId, 0, null, 'new-day') }
    if (changed.length) d.changed(changed)
    if (stored && next) await save(mine, { ...stored, snapshot: next }) // saved: kept even if the reload below fails
    await update(mine, g.userId, ROWS_MAX_AGE_MS, next)
  })

  return {
    refresh: (o?: { force?: boolean; peek?: (table: string) => Row[] | undefined }) => refresh(o),
    act: (a: WidgetAction) => act(a),
    hide,
    /** A widget was just placed: say so at once, then fill it. */
    added: async () => { await d.draw({ kind: 'loading' }); await refresh() },
    /** A widget was removed. With none left nothing is kept. */
    removed: async () => { if (!(await d.placed())) await forget() },
  }
}
export type WidgetService = ReturnType<typeof createWidgetService>
