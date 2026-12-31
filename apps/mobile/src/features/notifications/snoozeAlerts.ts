// Tells the person when a snooze ends, with the app closed too: one local notification per snoozed notification, planned on this phone. The server
// (send-reminders) pushes a notification only when it is made, never when it comes back. Dependencies injected for tests; the device wiring is in ./index.ts.
import { categoryEnabled, mayInterrupt, normalizePriority, notificationSettings, quietEndsAtMs, safeLink } from '@lifetrack/core/notifications'
import { lockedPush, SOURCE_MODULES } from '@lifetrack/core/notificationSources'
import type { Cols } from '../../data/rows'

type Notice = Cols<'notifications', 'id' | 'kind' | 'title' | 'body' | 'link' | 'priority' | 'read_at' | 'snoozed_until' | 'dismissed_at' | 'dedupe_key'>
export interface SnoozeInput {
  rows: Notice[]; tz: string; prefs: Record<string, boolean>; notificationSettings: unknown
  /** The modules behind a lock, open right now or not (coveredModules): the phone shows the alert to whoever holds it. */
  covered: readonly string[]
}
export interface SnoozeAlert { id: string; atMs: number; title: string; body: string; data: Record<string, unknown> }
export interface SnoozeAlertDeps {
  /** Schedule for a moment in time; the same id again replaces it. */
  schedule: (alert: SnoozeAlert) => Promise<unknown>
  /** Everything this app has scheduled, of any feature. */
  scheduled: () => Promise<{ id: string; data: unknown }[]>
  cancel: (id: string) => Promise<unknown>
  /** true when the OS lets us show notifications and push was not turned off for this phone; never prompts */
  canNotify: () => Promise<boolean>
  now?: () => number
}

const PREFIX = 'snooze-'
const MAX = 40 // iOS keeps at most 64 scheduled notifications for the whole app
export const isSnoozeAlert = (data: unknown) => !!data && typeof data === 'object' && (data as { snoozeEnded?: unknown }).snoozeEnded === true

/**
 * What the alert says: with a lock on its module no more than the push did (supabase/functions/send-reminders/smart.js). As there, only what LifeTrack works
 * out by itself is held back; a reminder the person wrote keeps its words.
 */
const wordsOf = (n: Notice, covered: readonly string[]) => {
  const module = SOURCE_MODULES[n.kind as keyof typeof SOURCE_MODULES]
  return n.dedupe_key?.startsWith('src:') && covered.includes(module) ? lockedPush(n) : { title: n.title, body: n.body ?? '' }
}

/**
 * The alerts to have scheduled now. As everywhere: nothing for a category that is off, and during quiet hours only an urgent one (if allowed). Any other
 * waits until quiet hours end, as on the web, and is dropped if it has been read by then.
 */
export function planSnoozeAlerts({ rows, tz, prefs, notificationSettings: raw, covered }: SnoozeInput, nowMs: number): SnoozeAlert[] {
  const settings = notificationSettings(raw)
  const out: SnoozeAlert[] = []
  for (const n of rows) {
    if (!n.snoozed_until || n.dismissed_at || n.read_at || !categoryEnabled(prefs, n.kind)) continue
    const until = Date.parse(n.snoozed_until)
    if (Number.isNaN(until)) continue
    const atMs = mayInterrupt(n, settings, until, tz) ? until : quietEndsAtMs(settings, until, tz)!
    if (atMs <= nowMs) continue
    out.push({
      // The time is in the id: a tap is acted on once per id, and the same notification can be snoozed again.
      id: `${PREFIX}${n.id}-${until}`, atMs, ...wordsOf(n, covered),
      data: { notificationId: n.id, kind: n.kind, link: safeLink(n.link), priority: normalizePriority(n.priority), snoozeEnded: true },
    })
  }
  return out.sort((a, b) => a.atMs - b.atMs).slice(0, MAX)
}

export function createSnoozeAlerts(d: SnoozeAlertDeps) {
  const now = d.now ?? Date.now
  let owner: string | null = null // the signed-in person; without one nothing is scheduled
  let last: SnoozeInput | null = null
  // What this run of the app has scheduled. Not kept: the first sync schedules everything again, as Android forgets alarms when an app is force-stopped.
  const done = new Map<string, string>()

  // One at a time, so quick changes (snooze, Undo, snooze) end with the last one.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = (fn: () => Promise<void>): Promise<void> => { const run = chain.then(fn); chain = run.catch(() => {}); return run }

  const cancelWhere = async (gone: (a: { id: string; data: unknown }) => boolean) => {
    for (const a of await d.scheduled()) if (a.id.startsWith(PREFIX) && gone(a)) { done.delete(a.id); await d.cancel(a.id).catch(() => {}) }
  }
  const apply = async () => {
    if (!owner || !last) return
    const plan = (await d.canNotify()) ? planSnoozeAlerts(last, now()) : []
    const keep = new Set(plan.map((a) => a.id))
    await cancelWhere((a) => !keep.has(a.id))
    for (const a of plan) {
      const sig = JSON.stringify(a)
      if (done.get(a.id) === sig) continue
      await d.schedule({ ...a, data: { ...a.data, owner } })
      done.set(a.id, sig)
    }
  }

  return {
    /** The signed-in app is open for this person: alerts someone else left on this phone go at once, before anything has loaded. */
    start: (userId: string) => serial(async () => {
      if (owner !== userId) { owner = userId; last = null }
      await cancelWhere((a) => (a.data as { owner?: unknown } | null)?.owner !== userId)
    }),
    /** Makes what is scheduled match the notifications as the server has them. Never call it before they have arrived: no rows means no alerts. */
    sync: (input: SnoozeInput) => serial(async () => { if (owner) last = input; await apply() }),
    /** The same rows again, after something else that matters may have changed: the permission, or push for this phone. */
    resync: () => serial(apply),
    /** Cancels everything, and plans nothing more until someone has signed in. */
    signOut: () => serial(async () => { owner = null; last = null; done.clear(); await cancelWhere(() => true) }),
  }
}
