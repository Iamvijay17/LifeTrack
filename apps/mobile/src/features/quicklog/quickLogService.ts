// Quick-log reminders on the phone: schedules the notifications (each with answer buttons) and logs the answer when a button is tapped, even with the
// app closed. Every device dependency is injected (no Expo imports here), so the rules are unit-tested without a phone. The device wiring is in ./index.ts.
// What the reminders are (types, questions, buttons, times) and the rules for them are in @lifetrack/core/quickLog, shared with the web editor.
import { addDays, dateStrInTz, timeStrInTz, zonedToMs } from '@lifetrack/utils'
import {
  buttonValues, categoryIdFor, goalReached, loggedText, logOp, notificationContent, parseQuickAction, planAll, quickActions, quickLogsOf,
} from '@lifetrack/core/quickLog'
import type { QuickInput, QuickItem } from './types'

export interface ActionDef { identifier: string; buttonTitle: string; options: { opensAppToForeground: boolean } }
export interface QuickContent { title: string; body: string; data?: Record<string, unknown>; categoryIdentifier?: string }
export interface DbError { message: string; code?: string; status?: number }
export interface DbResult<T = unknown> { data: T | null; error: DbError | null }
/** What log_water and add_water give back: the day's log, by itself or beside the new drink. */
export type WaterAnswer = { entry?: object; water_ml?: number; health?: { water_ml?: number } }
export type DrinkRow = { id: string; log_time: string | null; amount_ml: number }

export interface QuickLogDeps {
  /** Schedule one reminder for a moment in time, under the given id (the same id again replaces it). */
  schedule: (content: QuickContent, atMs: number, id: string) => Promise<void>
  cancel: (ids: string[]) => Promise<void>
  /** The ids of everything this app has scheduled, of any feature, and that has not been shown yet. */
  scheduled: () => Promise<string[]>
  /** Show a notification now. The same id as an earlier one replaces it (that is how "Logged 250 ml" takes the reminder's place). */
  present: (content: QuickContent, id: string) => Promise<void>
  dismiss: (id: string) => Promise<void>
  defineCategory: (id: string, actions: ActionDef[]) => Promise<void>
  storage: { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> }
  /** Who is signed in on this phone, also when the sign-in has run out and cannot be renewed for want of a connection. Null when nobody is. */
  userId: () => Promise<string | null>
  rpc: (fn: string, args: Record<string, unknown>) => Promise<DbResult<WaterAnswer>>
  upsert: (table: string, row: Record<string, unknown>, onConflict: string) => Promise<DbResult>
  /** The drinks of a day: id, log_time and amount_ml. */
  drinks: (date: string) => Promise<DbResult<DrinkRow[]>>
  /** true when the OS lets us show notifications; never prompts */
  canNotify: () => Promise<boolean>
  now?: () => number
  /** waits; the "Logged" message is taken away after a few seconds. Replaced in tests. */
  sleep?: (ms: number) => Promise<void>
}

export type { QuickInput as SyncInput }
/** A write that logs one answer: logOp(). */
type LogOp =
  | { kind: 'upsert'; table: string; row: Record<string, unknown>; onConflict: string }
  | { kind: 'rpc'; fn: string; args: Record<string, unknown>; fallback?: { fn: string; args: Record<string, unknown> } }
interface Slot { id: string; atMs: number; type: string }
/**
 * What the reminders were planned from: the settings that say when, and what each item's reminder says until `until` (the end of that day) and after it. The usual
 * amounts differ: today's leave out what is more than the goal still needs. Kept, so that further days can be planned with no screen open.
 */
interface Source { settings: Record<string, unknown>; until: number; today: Record<string, QuickContent>; later: Record<string, QuickContent> }
/** `user`: whose reminders these are. Missing in what an earlier version kept, as in Pending, and as `from`. */
interface State { user?: string | null; tz: string; goalMl: number; hideTotal?: boolean; slots: Slot[]; from?: Source }
interface Planned { itemId: string; type: string; atMs: number }
interface Pending { user?: string | null; type: string; value: number; date: string; time: string; claim?: string }
export type ResponseResult = 'ignored' | 'duplicate' | 'skipped' | 'logged' | 'queued' | 'failed' | 'signed-out'

const STATE_KEY = 'lifetrack:quick-log'
const PENDING_KEY = 'lifetrack:quick-log-pending'
const HANDLED_KEY = 'lifetrack:quick-log-handled'
const DEFAULT_TZ = 'Asia/Kolkata'
const MAX_PENDING = 20 // answers kept for a later try; more than this is not a real queue
const DUE_MS = 5_000 // planAll leaves out what comes this soon
/** After a start of the app this many are scheduled at once, about two days of a reminder that comes every hour. The others follow, a few at a time. */
const AT_ONCE = 30
const FEW = 10
const PAUSE_MS = 3_000
const LATE_MS = 15 * 60_000 // a phone that saves battery may give a reminder some minutes late
export const slotId = (itemId: string, atMs: number) => `ql-${itemId}-${atMs}`
const slotOf = (p: Planned): Slot => ({ id: slotId(p.itemId, p.atMs), atMs: p.atMs, type: p.type })
const SLOT_ID = /^ql-([a-z0-9]+)-(\d{10,})$/
/** The day a reminder asked about, from the slot time in its id; null for any other id. */
const slotDate = (id: string, tz: string) => { const m = SLOT_ID.exec(id); return m ? dateStrInTz(Number(m[2]), tz) : null }
const says = (from: Source | undefined, x: Slot) => from?.[x.atMs < from.until ? 'today' : 'later'][SLOT_ID.exec(x.id)?.[1] ?? '']
const dayEnd = (nowMs: number, tz: string) => zonedToMs(addDays(dateStrInTz(nowMs, tz), 1), '00:00', tz)

const missingFunction = (e: DbError) => e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist/i.test(e.message)
/** Failures worth trying again later: no network, a server that is busy, a sign-in that has to be renewed, or a lock (the app lock or a Nutrition / Health module lock) that opening the app clears. */
const retryable = (e: DbError) =>
  /network|fetch|timeout|timed out|offline|failed to connect/i.test(e.message) || [401, 408, 429, 502, 503, 504].includes(e.status ?? 0) || /^PGRST30[13]$/.test(e.code ?? '')
  || e.code === '42501' || /row-level security|permission denied|locked/i.test(e.message)
const thrown = (e: unknown) => {
  const { message = String(e), code, status } = (e ?? {}) as Partial<DbError>
  return { ok: false as const, error: { message: String(message), code, status } satisfies DbError }
}

export function createQuickLogs(d: QuickLogDeps) {
  const now = d.now ?? Date.now
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const read = async <T>(key: string, fallback: T): Promise<T> => { try { return JSON.parse((await d.storage.getItem(key)) ?? 'null') ?? fallback } catch { return fallback } }
  const write = (key: string, v: unknown) => d.storage.setItem(key, JSON.stringify(v))

  // One thing at a time: the screen can ask for a re-plan while a button tap is still being handled.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run }
  const handledHere = new Set<string>()
  /**
   * The reminders scheduled since the app was started. Android forgets every alarm when an app is force-stopped (some phones do that when it is swiped away) and
   * does not say so, so after a start each one is scheduled once more.
   */
  const here = new Set<string>()

  const cancelAll = async () => {
    const s = await read<State | null>(STATE_KEY, null)
    if (s?.slots?.length) await d.cancel(s.slots.map((x) => x.id)).catch(() => {})
    await d.storage.removeItem(STATE_KEY)
  }

  /** The reminder content for one item, with the buttons it shows after `totalMl` of water that day. */
  const prepare = (item: QuickItem, input: QuickInput, nowMs: number, totalMl = input.context.waterMl) => {
    const tz = input.user?.timezone || DEFAULT_TZ
    const goalMl = Number(input.user?.water_goal_ml) || 0
    const values: number[] = buttonValues(item, { waterLogs: input.waterLogs, today: dateStrInTz(nowMs, tz), goalMl, totalMl })
    const skip = item.skip !== false
    return { content: notificationContent(item, { values, goalMl }) as QuickContent, category: categoryIdFor(item.type, values, skip) as string, actions: quickActions(item.type, values, skip) as ActionDef[] }
  }

  const schedule = async (from: Source, slots: Slot[]) => {
    for (const x of slots) { await d.schedule(says(from, x)!, x.atMs, x.id); here.add(x.id) }
  }
  let resuming = false
  /** The reminders of the days after, which a force-stop may have taken away: a few at a time, so that opening the app stays quick. */
  const resume = async () => {
    if (resuming) return
    resuming = true
    try {
      for (let more = true; more;) {
        await sleep(PAUSE_MS)
        more = await serial(async () => {
          const s = await read<State | null>(STATE_KEY, null)
          const rest = s?.from ? s.slots.filter((x) => !here.has(x.id) && x.atMs > now() + DUE_MS) : []
          if (rest.length) await schedule(s!.from!, rest.slice(0, FEW))
          return rest.length > FEW
        })
      }
    } finally { resuming = false }
  }

  /** Makes the scheduled reminders match the list in the account, today's state and the history. Only what changed is scheduled again. */
  const sync = (input: QuickInput) => serial(async () => {
    const nowMs = now()
    const tz = input.user?.timezone || DEFAULT_TZ
    const goalMl = Number(input.user?.water_goal_ml) || 0
    const items = quickLogsOf(input.user) as QuickItem[]
    const plan: Planned[] = planAll({ nowMs, tz, user: input.user, items, context: { goalMl, ...input.context } })
    if (!plan.length || !(await d.canNotify())) { await cancelAll(); return 0 }
    const user = await d.userId()
    const today = items.map((i) => ({ id: i.id, ...prepare(i, input, nowMs) }))
    const later = items.map((i) => ({ id: i.id, ...prepare(i, input, nowMs, 0) }))
    const contents = (of: typeof today) => Object.fromEntries(of.map((p) => [p.id, p.content]))
    const { timezone, water_goal_ml, notification_prefs, notification_settings } = (input.user ?? {}) as Record<string, unknown>
    const from: Source = {
      settings: { timezone, water_goal_ml, notification_prefs, notification_settings, habit_prefs: { quick_logs: items } },
      until: dayEnd(nowMs, tz), today: contents(today), later: contents(later),
    }
    const old = await read<State | null>(STATE_KEY, null)
    const slots = plan.map(slotOf)
    const wanted = new Set(slots.map((x) => x.id))
    // One that is due this very moment is not in the plan any more, but it is wanted. What is long past is for takeMissed().
    const stale = (old?.slots ?? []).filter((x) => !wanted.has(x.id) && x.atMs > nowMs + DUE_MS).map((x) => x.id)
    if (stale.length) await d.cancel(stale).catch(() => {})
    const before = new Map((old?.slots ?? []).map((x) => [x.id, JSON.stringify(says(old?.from, x))]))
    const fresh = slots.filter((x, i) => before.get(x.id) !== JSON.stringify(says(from, x)) || (i < AT_ONCE && !here.has(x.id)))
    if (fresh.length) {
      const buttons = new Map([...today, ...later].map((p) => [p.category, p.actions]))
      for (const [category, actions] of buttons) await d.defineCategory(category, actions)
      await schedule(from, fresh)
    }
    await write(STATE_KEY, { user, tz, goalMl, hideTotal: !!input.hideTotal, slots, from } satisfies State)
    if (slots.some((x) => !here.has(x.id))) resume().catch(() => {}) // not waited for
    return plan.length
  })

  /**
   * Plans further days with no screen open, from what the last `sync` left. Whoever only answers the notifications, and never opens LifeTrack, would otherwise
   * get the last one a week later. Today stays as it is: which of today's questions still need an answer is only known with the app open.
   */
  const planAhead = () => serial(async () => {
    const state = await read<State | null>(STATE_KEY, null)
    if (!state?.from || !(await d.canNotify())) return 0
    const { tz, from } = state
    const nowMs = now()
    const until = dayEnd(nowMs, tz)
    const there = new Set(state.slots.map((x) => x.id))
    const plan: Planned[] = planAll({ nowMs, tz, user: from.settings })
    const fresh = plan.map(slotOf).filter((x) => x.atMs >= until && !there.has(x.id))
    if (!fresh.length) return 0
    await schedule(from, fresh)
    await write(STATE_KEY, { ...state, slots: [...state.slots.filter((x) => x.atMs > nowMs), ...fresh] } satisfies State)
    return fresh.length
  })

  /**
   * How many reminders never came; each is counted once. Android takes a reminder off its list when it shows it, so one that is long due and still there had no
   * alarm any more: the phone had stopped LifeTrack, or was switched off.
   */
  const takeMissed = () => serial(async () => {
    const missed = (await d.scheduled()).filter((id) => now() - Number(SLOT_ID.exec(id)?.[2]) > LATE_MS)
    if (missed.length) await d.cancel(missed)
    return missed.length
  })

  /** Writes one answer. Water goes through `log_water` (falling back to the day's total on a database without it); the rest set a column of the day's health log. */
  const log = async (type: string, value: number, date: string, time: string): Promise<{ ok: true; totalMl: number | null } | { ok: false; error: DbError }> => {
    const op = logOp(type, value, { date, time }) as LogOp
    if (op.kind === 'upsert') {
      const r = await d.upsert(op.table, op.row, op.onConflict)
      return r.error ? { ok: false, error: r.error } : { ok: true, totalMl: null }
    }
    let r = await d.rpc(op.fn, op.args)
    if (r.error && missingFunction(r.error) && op.fallback) {
      // A database without the nutrition migration (0009) has only the day's total: add to that, so the drink still counts.
      r = await d.rpc(op.fallback.fn, op.fallback.args)
      return r.error ? { ok: false, error: r.error } : { ok: true, totalMl: Number(r.data?.water_ml ?? NaN) || null }
    }
    return r.error ? { ok: false, error: r.error } : { ok: true, totalMl: Number(r.data?.health?.water_ml ?? NaN) || null }
  }

  /**
   * Is this answer there already? It is, when it was only the server's word that got lost. That matters for a drink, which would be added a second time; the
   * others set a value. `taken`: the drinks that were found for another answer.
   */
  const arrived = async (p: Pending, taken: Set<string>) => {
    if (p.type !== 'water') return false
    const r = await d.drinks(p.date)
    if (r.error && retryable(r.error)) throw r.error
    const drink = (r.data ?? []).find((w) => w.amount_ml === p.value && w.log_time?.slice(0, 5) === p.time && !taken.has(w.id))
    if (drink) taken.add(drink.id)
    return !!drink
  }
  const again = async (p: Pending, taken: Set<string>) => ((await arrived(p, taken)) ? { ok: true as const } : log(p.type, p.value, p.date, p.time))

  /** Writes the list of waiting answers, or removes it when nothing waits. */
  const keep = (list: Pending[]) => (list.length ? write(PENDING_KEY, list) : d.storage.removeItem(PENDING_KEY))
  const mine = (p: Pending, user: string | null) => !p.user || p.user === user

  /** Answers that could not be logged at the time (no network, a lock) are tried again here. Those of another account wait until that person is back. */
  const flushPending = () => serial(async () => {
    const list = await read<Pending[]>(PENDING_KEY, [])
    if (!list.length) return 0
    const left: Pending[] = []
    const taken = new Set<string>()
    let done = 0
    for (const p of list) {
      const user = await d.userId() // each time: somebody else can have signed in meanwhile
      if (!user || !mine(p, user)) { left.push(p); continue }
      const r = await again(p, taken).catch(thrown)
      if (r.ok) done += 1
      else if (retryable(r.error)) left.push(p)
    }
    await keep(left)
    return done
  })

  /** The reminders of this type for `date` are no longer wanted once that day's answer is in. Other days stay. */
  const dropSlots = async (type: string, date: string) => {
    const s = await read<State | null>(STATE_KEY, null)
    if (!s) return
    const gone = s.slots.filter((x) => x.type === type && dateStrInTz(x.atMs, s.tz || DEFAULT_TZ) === date)
    if (!gone.length) return
    await d.cancel(gone.map((x) => x.id)).catch(() => {})
    await write(STATE_KEY, { ...s, slots: s.slots.filter((x) => !gone.includes(x)) })
  }

  type Resp = { actionIdentifier: string; notification: { request: { identifier: string } } }
  const handle = async (resp: Resp): Promise<{ result: ResponseResult; clear?: string }> => {
    const out = (result: ResponseResult, clear?: string) => ({ result, clear })
    const action = parseQuickAction(resp?.actionIdentifier)
    if (!action) return out('ignored')
    const nid = resp.notification.request.identifier
    // The same tap can arrive twice (the background task and the app's own listener when the app is alive but in the background): log once.
    const claim = `${nid}|${resp.actionIdentifier}`
    const seen = await read<string[]>(HANDLED_KEY, [])
    if (handledHere.has(claim) || seen.includes(claim)) return out('duplicate')
    handledHere.add(claim)
    await write(HANDLED_KEY, [...seen, claim].slice(-30))

    if (action.kind === 'skip') { await d.dismiss(nid).catch(() => {}); return out('skipped') }

    const { type, value } = action as { type: string; value: number }
    const state = await read<State | null>(STATE_KEY, null)
    const tz = state?.tz || DEFAULT_TZ
    // Water counts when it is tapped. Mood and sleep answer the day that was asked about, even when tapped the next morning.
    const date = (type !== 'water' && slotDate(nid, tz)) || dateStrInTz(now(), tz)
    const time = timeStrInTz(now(), tz)
    const link = type === 'water' ? '/nutrition' : '/health'
    const signedIn = await d.userId()
    const user = signedIn ?? state?.user ?? null // the server can have ended the sign-in: the reminder still tells whose answer this is
    if (!user) {
      await d.present({ title: 'Sign in to log this', body: 'Open LifeTrack and sign in, then try again.', data: { kind: 'quicklog-logged', link: '/' } }, nid)
      return out('signed-out')
    }
    // Kept first, and taken away once it is saved: Android can end the app while it still waits for the server.
    await write(PENDING_KEY, [...(await read<Pending[]>(PENDING_KEY, [])), { user, type, value, date, time, claim }].slice(-MAX_PENDING))
    const later = async (body: string) => { await d.present({ title: 'Saved for later', body, data: { kind: 'quicklog-logged', link: signedIn ? link : '/' } }, nid); return out('queued') }
    if (!signedIn) return later('Sign in to LifeTrack again, and it will be added.')
    const r = await log(type, value, date, time).catch(thrown)
    if (!r.ok && retryable(r.error)) return later('It could not be logged just now. LifeTrack will add it the next time you open it.')
    await keep((await read<Pending[]>(PENDING_KEY, [])).filter((p) => p.claim !== claim))
    if (r.ok) {
      const goalMl = state?.goalMl ?? 0
      const totalMl = state && !state.hideTotal ? r.totalMl : null // nothing kept: nobody knows here whether there is a lock
      await d.present({ ...loggedText(type, value, { totalMl, goalMl }), data: { kind: 'quicklog-logged', link } }, nid)
      if (type !== 'water' || (r.totalMl != null && goalReached(goalMl, r.totalMl))) await dropSlots(type, date)
      return out('logged', nid)
    }
    await d.present({ title: 'Could not log that', body: 'Open LifeTrack and add it there.', data: { kind: 'quicklog-logged', link } }, nid)
    return out('failed')
  }

  /** A button was tapped (with the app closed, in the background or open: see ./task.ts). `logged` runs at once when the answer is saved, to show it elsewhere. */
  const handleResponse = async (resp: Resp, logged?: () => Promise<unknown>): Promise<ResponseResult> => {
    const { result, clear } = await serial(() => handle(resp))
    if (clear) {
      const shown = logged?.().catch(() => {})
      await sleep(5000) // the confirmation was only to say it worked
      await d.dismiss(clear).catch(() => {})
      await shown
    }
    return result
  }

  return {
    sync,
    planAhead,
    takeMissed,
    handleResponse,
    flushPending,
    /** Remove every scheduled reminder (sign-out, or everything was switched off). */
    cancelAll: () => serial(cancelAll),
    /** Sign-out: also forgets this person's answers that still wait. Those of somebody else stay for them. */
    signOut: () => serial(async () => {
      const user = (await d.userId()) ?? (await read<State | null>(STATE_KEY, null))?.user ?? null
      await cancelAll()
      await keep(user ? (await read<Pending[]>(PENDING_KEY, [])).filter((p) => !mine(p, user)) : [])
    }),
    /** A test reminder in a few seconds with the item's own question and buttons, so you can see them work. It is not one of the kept slots. */
    async sendTest(item: QuickItem, input: QuickInput) {
      const p = prepare(item, input, now())
      await d.defineCategory(p.category, p.actions)
      const at = now() + 4000
      await d.schedule(p.content, at, `ql-test-${at}`)
    },
  }
}
export type QuickLogs = ReturnType<typeof createQuickLogs>
