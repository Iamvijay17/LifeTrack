import { dismissPatch, readPatch, restorePatch, snoozePatch, unreadPatch, validateSnooze } from '@lifetrack/core/notifications'
import { dayLabel } from '@lifetrack/core/calendarView'
import { fmtClock, localDayMinutes } from '@lifetrack/utils'
import { webLinkToRoute } from '../../lib/deepLinks'

type Row = { id: string; [k: string]: any }

/** "Today, 6:00 PM", "Tomorrow, 8:00 AM", "Mon, 16 Nov, 8:00 AM": an instant in the person's timezone and clock. */
export function whenText(ms: number, tz: string, nowMs = Date.now(), hour12 = true) {
  const { date, minutes } = localDayMinutes(ms, tz)
  return `${dayLabel(date, localDayMinutes(nowMs, tz).date)}, ${fmtClock(minutes, hour12)}`
}

/** The screen a notification leads to, or null when it has none (no link, or a link back to the notifications themselves). */
export function targetOf(n: { link?: string | null }): string | null {
  const route = n.link ? webLinkToRoute(n.link) : null
  return route === '/module/notifications' ? null : route
}

interface Deps {
  api: any
  /** `shown`, not `peek`: until the server has answered, what is on screen is the copy saved on this phone, and a failed change is put back there too. */
  store: { shown(table: string): Row[]; patch(table: string, rows: Row[]): unknown }
  when: (ms: number) => string
  say: (toast: { id: string; title: string; description?: string; action?: { label: string; onPress: () => void } }) => void
  fail: (error: unknown) => void
}

/**
 * What a person can do to a notification. The rules and the writes are the shared ones (@lifetrack/core/notifications, @lifetrack/data); this adds how it
 * feels: a change shows at once and is put back, with the reason, if saving fails, and dismiss and snooze offer Undo. Each resolves to whether it was saved.
 */
export function createNotificationActions({ api, store, when, say, fail }: Deps) {
  const current = (id: string) => store.shown('notifications').find((r) => r.id === id)
  const attempt = async (n: Row, patch: Record<string, unknown>, call: () => Promise<unknown>) => {
    const before = current(n.id) ?? n
    store.patch('notifications', [{ ...before, ...patch }])
    try {
      await call()
      return true
    } catch (e) {
      const now = current(n.id) // it may have been deleted on another device meanwhile: then there is nothing to put back
      if (now) store.patch('notifications', [{ ...now, ...Object.fromEntries(Object.keys(patch).map((k) => [k, before[k] ?? null])) }])
      fail(e)
      return false
    }
  }
  const several = async (run: () => Promise<unknown>) => {
    try { await run(); return true } catch (e) { fail(e); return false }
  }
  const restore = (n: Row) => attempt(n, restorePatch(), () => api.restoreNotification(n))
  const undo = (onPress: () => void) => ({ label: 'Undo', onPress })

  return {
    restore,
    read: async (n: Row) => (n.read_at ? true : attempt(n, readPatch(Date.now()), () => api.markNotificationRead(n))),
    unread: async (n: Row) => (n.read_at ? attempt(n, unreadPatch(), () => api.markNotificationUnread(n)) : true),
    async dismiss(n: Row) {
      const saved = await attempt(n, dismissPatch(n, Date.now()), () => api.dismissNotification(n))
      if (saved) say({ id: `dismiss:${n.id}`, title: 'Dismissed', description: n.title, action: undo(() => { restore(n) }) })
      return saved
    },
    async snooze(n: Row, untilMs: number) {
      const problem = validateSnooze(untilMs, Date.now())
      if (problem) { fail(new Error(problem)); return false }
      const saved = await attempt(n, snoozePatch(untilMs), () => api.snoozeNotification(n, untilMs))
      if (saved) say({ id: `snooze:${n.id}`, title: `Snoozed until ${when(untilMs)}`, description: n.title, action: undo(() => { restore(n) }) })
      return saved
    },
    readAll: () => several(() => api.markAllRead()),
    async dismissAll(rows: Row[]) {
      const saved = await several(() => api.dismissNotifications(rows))
      if (saved) say({ id: `dismiss-all:${rows.map((r) => r.id).join()}`, title: `Read notifications dismissed (${rows.length})`, action: undo(() => { several(() => Promise.all(rows.map((r) => api.restoreNotification(r)))) }) })
      return saved
    },
    /** Deletes for good (from the history). */
    remove: (rows: Row[]) => several(() => api.deleteNotifications(rows.map((r) => r.id))),
  }
}
export type NotificationActions = ReturnType<typeof createNotificationActions>
