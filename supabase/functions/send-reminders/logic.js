// Pure reminder → notification → push pipeline. No I/O: everything is injected, so it runs the same in
// Deno (index.ts) and in Node tests. The reminder rules themselves come from @lifetrack/core via `core` (see scripts/sync-function-core.mjs).
import { smartNotifications } from './smart.js'

export const CHUNK = 100 // Expo accepts up to 100 messages per request
export const DEFAULT_TZ = 'Asia/Kolkata'
/** The "not logged today" nudge is only worked out in this long after the person's evening time. The job runs every minute, so a short window is
 *  enough, and it keeps the extra queries to a handful of minutes a day. If the job was down for longer, the web app (when open) still raises it. */
export const LOG_NUDGE_WINDOW_MIN = 15
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
/** The modules a person has behind a lock, as the database enforces it: the whole-app lock has always closed Finance and Journal & notes. */
const LEGACY_LOCKED = ['finance', 'notes']
export const lockedModuleKeys = (sec) => (!sec?.app_lock_enabled ? [] : sec.lock_scope === 'modules' ? sec.locked_modules ?? [] : LEGACY_LOCKED)

/**
 * @param deps.db   { listActiveReminders(maxDate), listSettings(userIds), insertNotification(row), updateReminder(id, patch), listTokens(userIds), deleteTokens(tokens) }
 *                  insertNotification returns the inserted row, or null when the dedupe key already exists.
 *                  Optional, for the "not logged today" nudge (it only runs when all four exist): listPushUserIds(), listSecurity(userIds),
 *                  notifiedKeys(userIds, keys) → Set of `${userId}|${key}`, listLogRows(userIds, fromDate) → { transactions, food, health } rows with user_id.
 *                  Optional, for calendar alerts (they only run when both exist): listCalendarAlertRows(nowMs) → { tasks, events, exceptions } rows with
 *                  user_id, of everyone, that could have an alert due now; notifiedKeys as above.
 *                  Optional, for smart notifications (smart.js; they only run when both exist, with listPushUserIds and listSecurity as above):
 *                  readRows({ table, columns, ids, filters }) → the rows of those people; lastSmartAt() → the `smartAt` (ms) of the last run, or null.
 * @param deps.push { send(messages) → Promise<Array<{status:'ok'|'error', details?:{error?:string}}>> } (same order as messages)
 * @param deps.core { dueReminders, afterFire, reminderNotification, notificationSettings, mayInterrupt, todayStr, timeStrInTz, loggingCandidates, logNudgeEnabled,
 *                    dueCalendarAlerts, alertNotification, categoryEnabled, deliveryMessages } and, for smart notifications, everything notificationSources.js
 *                    exports, healthLogsWithDrinks, addDays, monthStart, monthEnd and weekday
 */
export async function runReminders({ db, push, core, nowMs = Date.now() }) {
  const now = new Date(nowMs)
  // Anything due in the user's local time is on or before (UTC today + 1): covers every timezone up to UTC+14.
  const maxDate = new Date(nowMs + 86_400_000).toISOString().slice(0, 10)
  const reminders = await db.listActiveReminders(maxDate)
  const settings = await db.listSettings([...new Set(reminders.map((r) => r.user_id))])

  const stats = { checked: reminders.length, fired: 0, skippedByPrefs: 0, duplicates: 0, quietHeld: 0, pushed: 0, pushErrors: 0, tokensRemoved: 0, failed: 0 }
  const created = [] // newly inserted notifications to push

  // The time zone is whatever the person saved in their settings. One that the runtime does not know would throw from Intl, so it falls
  // back to the default instead of failing; and one reminder that fails never stops the others (or the pushes of those already made).
  const zones = new Map()
  const zoneOf = (s) => {
    const tz = s?.timezone || DEFAULT_TZ
    if (!zones.has(tz)) {
      let ok = true
      try { core.todayStr(tz, now) } catch { ok = false }
      zones.set(tz, ok ? tz : DEFAULT_TZ)
    }
    return zones.get(tz)
  }

  // The people with a phone registered, with their settings loaded: read once a run, for the nudge and the smart notifications.
  let phoneUsers
  const phones = () => (phoneUsers ??= (async () => {
    const ids = await db.listPushUserIds()
    const unknown = ids.filter((id) => !settings.has(id))
    if (unknown.length) for (const [id, row] of await db.listSettings(unknown)) settings.set(id, row)
    return ids
  })())

  for (const r of reminders) {
    try {
      const s = settings.get(r.user_id)
      const tz = zoneOf(s)
      const today = core.todayStr(tz, now)
      const nowTime = core.timeStrInTz(now, tz)
      if (core.dueReminders([r], today, nowTime).length === 0) continue

      const prefs = s?.notification_prefs ?? {}
      if (prefs[r.kind] !== false) {
        const row = await db.insertNotification({ user_id: r.user_id, ...core.reminderNotification(r, today, tz) })
        if (row) { created.push(row); stats.fired++ } else stats.duplicates++
      } else stats.skippedByPrefs++
      // Always advance the reminder (one-off → inactive, repeating → next date), exactly like the app does.
      await db.updateReminder(r.id, core.afterFire(r, today))
    } catch {
      stats.failed++ // tried again next minute; the dedupe key stops a second notification if this one was already inserted
    }
  }

  // Alerts on calendar events and timed tasks: the same rules and keys as the web app (packages/core/src/calendarAlerts.js), so whichever raises one first wins.
  if (db.listCalendarAlertRows && db.notifiedKeys) {
    stats.calendarAlerts = 0
    try {
      await calendarAlerts({ db, core, settings, zoneOf, nowMs, stats, created })
    } catch {
      stats.failed++ // reminders above are already saved, and an alert can still be raised by the next runs (15 minutes)
    }
  }

  // "You have not logged today": the same rule the web app uses (see packages/core/src/logNudge.js), worked out here too so it reaches the phone
  // when the app is closed. Both use the key `src:log:<day>`, so whichever comes first wins and nobody is told twice.
  if (db.listPushUserIds && db.listSecurity && db.notifiedKeys && db.listLogRows) {
    stats.logNudges = 0
    try {
      await logNudges({ db, core, settings, phones, zoneOf, now, nowMs, stats, created })
    } catch {
      stats.failed++ // best effort: reminders above are already saved, and the next minute tries again
    }
  }

  // Tasks due, habits left, bills, interviews and the other smart notifications: the same rules and keys as the apps, so here too whichever comes first wins.
  if (db.readRows && db.lastSmartAt) {
    stats.smart = 0
    try {
      // Everything up to now is dealt with: the next run starts from here. Without a smartAt it looks back over the whole window again.
      if (await smartNotifications({ db, core, settings, phones, zoneOf, nowMs, stats, created })) stats.smartAt = now.toISOString()
    } catch {
      stats.failed++
    }
  }

  // Quiet hours: the notification is in the inbox either way, but only an urgent one (if the person allows it) is pushed to their phone.
  const toPush = created.filter((n) => {
    const s = settings.get(n.user_id)
    const ok = core.mayInterrupt(n, core.notificationSettings(s?.notification_settings), nowMs, zoneOf(s))
    if (!ok) stats.quietHeld++
    return ok
  })

  if (toPush.length) {
    const tokens = await db.listTokens([...new Set(toPush.map((n) => n.user_id))])
    const byUser = new Map()
    for (const t of tokens) byUser.set(t.user_id, [...(byUser.get(t.user_id) ?? []), t.token])
    const messages = pushMessages(toPush, core).flatMap(({ userId, ...message }) => (byUser.get(userId) ?? []).map((to) => ({ to, ...message })))
    const dead = new Set()
    for (let i = 0; i < messages.length; i += CHUNK) {
      const batch = messages.slice(i, i + CHUNK)
      let tickets
      try { tickets = await push.send(batch) } catch { stats.pushErrors += batch.length; continue } // inbox rows are saved; push is best-effort
      tickets.forEach((t, k) => {
        if (t.status === 'ok') stats.pushed++
        else { stats.pushErrors++; if (t.details?.error === 'DeviceNotRegistered') dead.add(batch[k].to) }
      })
    }
    if (dead.size) { await db.deleteTokens([...dead]); stats.tokensRemoved = dead.size }
  }
  return stats
}

/**
 * What to push for these notifications: one message each. The smart ones of a person's morning or evening fall due in the same minute, so those that would
 * read the same (a locked module's) are sent once, and more than three become a single message, as they do on the web. That one counts them all.
 */
function pushMessages(rows, core) {
  const message = (n, data) => ({ userId: n.user_id, title: n.title, body: n.body || '', sound: 'default', priority: 'high', channelId: 'reminders', data })
  const single = (n) => message(n, { notificationId: n.id, kind: n.kind, link: n.link, priority: n.priority ?? 'normal' })
  const isSmart = (n) => n.dedupe_key?.startsWith('src:')
  const out = rows.filter((n) => !isSmart(n)).map(single)
  const smart = rows.filter(isSmart)
  for (const userId of new Set(smart.map((n) => n.user_id))) {
    const mine = smart.filter((n) => n.user_id === userId)
    const distinct = mine.filter((n, i) => mine.findIndex((m) => m.title === n.title && m.body === n.body) === i)
    const messagesFor = (announce) => core.deliveryMessages({ announce, release: [] })
    const separate = messagesFor(distinct)
    const messages = separate.length < distinct.length ? messagesFor([...distinct, ...mine.filter((n) => !distinct.includes(n))]) : separate
    for (const m of messages)
      out.push(m.rows.length === 1 ? single(m.rows[0]) : message({ user_id: userId, title: m.title, body: m.body }, { link: m.link, priority: m.priority }))
  }
  return out
}

/** How many alerts are looked up at once: their keys go in the URL. */
const KEY_SLICE = 40

/**
 * Raises the calendar alerts that are due. The notification row is the claim: only the run (or app) whose insert succeeds goes on to push, so overlapping
 * runs and a later run send nothing twice. Nothing is remembered between runs: rows are read fresh, so a moved, cancelled or deleted event is right at once.
 * Locks: events and tasks belong to no lockable module and stay readable while the app or a module is locked (like reminders), and nothing else is read.
 */
async function calendarAlerts({ db, core, settings, zoneOf, nowMs, stats, created }) {
  const rows = await db.listCalendarAlertRows(nowMs)
  const people = new Map()
  for (const table of ['tasks', 'events', 'exceptions'])
    for (const r of rows[table] ?? []) {
      if (!people.has(r.user_id)) people.set(r.user_id, { tasks: [], events: [], exceptions: [] })
      // A zone the runtime does not know would throw for everything this person has; it is read as the default instead.
      people.get(r.user_id)[table].push(table === 'events' ? { ...r, timezone: zoneOf(r) } : r)
    }
  const unknown = [...people.keys()].filter((id) => !settings.has(id))
  if (unknown.length) for (const [id, row] of await db.listSettings(unknown)) settings.set(id, row)

  const due = []
  for (const [id, data] of people) {
    const s = settings.get(id)
    if (!core.categoryEnabled(s?.notification_prefs, 'event')) continue
    try {
      for (const a of core.dueCalendarAlerts(data, { tz: zoneOf(s), nowMs })) due.push({ id, row: { user_id: id, ...core.alertNotification(a, nowMs) } })
    } catch {
      stats.failed++ // one person's unreadable event never stops the others
    }
  }
  for (let i = 0; i < due.length; i += KEY_SLICE) {
    const part = due.slice(i, i + KEY_SLICE)
    // An alert stays "due" for 15 minutes; this avoids a pointless insert in each of those runs. The insert is still what decides.
    const done = await db.notifiedKeys([...new Set(part.map((d) => d.id))], part.map((d) => d.row.dedupe_key))
    for (const { id, row } of part) {
      if (done.has(`${id}|${row.dedupe_key}`)) continue
      try {
        const saved = await db.insertNotification(row)
        if (saved) { created.push(saved); stats.calendarAlerts++ } else stats.duplicates++
      } catch {
        stats.failed++ // tried again next minute, while the alert is still due
      }
    }
  }
}

/** Raises the "not logged today" notification for people with a phone registered, in the first minutes after their evening time. */
async function logNudges({ db, core, settings, phones, zoneOf, now, nowMs, stats, created }) {
  const ids = await phones()
  const prefsOf = (id) => settings.get(id)?.notification_prefs ?? {}
  const settingsOf = (id) => core.notificationSettings(settings.get(id)?.notification_settings)

  // Who is inside the window right now, and under which key.
  const due = []
  for (const id of ids) {
    const st = settingsOf(id)
    if (!core.logNudgeEnabled(st, prefsOf(id))) continue
    const tz = zoneOf(settings.get(id))
    const start = toMin(st.evening)
    const minute = toMin(core.timeStrInTz(now, tz))
    if (minute < start || minute >= Math.min(start + LOG_NUDGE_WINDOW_MIN, 1440)) continue
    due.push({ id, tz, st, key: `src:log:${core.todayStr(tz, now)}` })
  }
  if (!due.length) return

  const done = await db.notifiedKeys(due.map((d) => d.id), [...new Set(due.map((d) => d.key))])
  const todo = due.filter((d) => !done.has(`${d.id}|${d.key}`))
  if (!todo.length) return

  // Nine days back covers the 7-day habit window in every time zone; the rule itself counts the days exactly.
  const from = new Date(nowMs - 9 * 86_400_000).toISOString().slice(0, 10)
  const rows = await db.listLogRows(todo.map((d) => d.id), from)
  const mine = (list, id) => (list ?? []).filter((r) => r.user_id === id)
  const security = await db.listSecurity(todo.map((d) => d.id))
  for (const d of todo) {
    try {
      // A locked module is not read at all (null = unknown), whether or not this session is unlocked: the lock is the person's wish for privacy.
      const locked = lockedModuleKeys(security.get(d.id))
      const data = {
        transactions: locked.includes('finance') ? null : mine(rows.transactions, d.id),
        food: locked.includes('nutrition') ? null : mine(rows.food, d.id),
        health: locked.includes('health') ? null : mine(rows.health, d.id),
      }
      for (const c of core.loggingCandidates(data, { nowMs, tz: d.tz, settings: d.st, prefs: prefsOf(d.id) })) {
        if (!(c.dueMs <= nowMs && nowMs < c.expiresMs)) continue
        const row = await db.insertNotification({
          user_id: d.id, kind: c.kind, title: c.title.slice(0, 200), body: c.body, link: c.link, priority: c.priority,
          due_at: new Date(c.dueMs).toISOString(), dedupe_key: c.key,
        })
        if (row) { created.push(row); stats.logNudges++ } else stats.duplicates++
      }
    } catch {
      stats.failed++
    }
  }
}
