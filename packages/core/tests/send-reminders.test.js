import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { timeStrInTz, todayStr } from '@lifetrack/utils'
import { afterFire, dueReminders, reminderNotification } from '../src/reminders'
import { mayInterrupt, notificationSettings } from '../src/notifications'
import { loggingCandidates, logNudgeEnabled } from '../src/logNudge'
import { runReminders } from '../../../supabase/functions/send-reminders/logic.js'
import { expected } from '../../../scripts/sync-function-core.mjs'

const core = { afterFire, dueReminders, reminderNotification, notificationSettings, mayInterrupt, timeStrInTz, todayStr, loggingCandidates, logNudgeEnabled }
const U1 = 'user-1', U2 = 'user-2'

/** In-memory stand-in for the service-role database, enforcing the notification dedupe key like Postgres does. */
function fakeDb({ reminders, settings = {}, tokens = [] }) {
  const state = { reminders: structuredClone(reminders), notifications: [], tokens: structuredClone(tokens), deleted: [] }
  const db = {
    listActiveReminders: async (maxDate) => state.reminders.filter((r) => r.active && r.remind_date <= maxDate),
    listSettings: async (ids) => new Map(ids.filter((id) => settings[id]).map((id) => [id, settings[id]])),
    insertNotification: async (row) => {
      if (state.notifications.some((n) => n.user_id === row.user_id && n.dedupe_key === row.dedupe_key)) return null
      const n = { id: `n${state.notifications.length + 1}`, body: '', ...row }; state.notifications.push(n); return n
    },
    updateReminder: async (id, patch) => { Object.assign(state.reminders.find((r) => r.id === id), patch) },
    listTokens: async (ids) => state.tokens.filter((t) => ids.includes(t.user_id)),
    deleteTokens: async (toks) => { state.deleted.push(...toks); state.tokens = state.tokens.filter((t) => !toks.includes(t.token)) },
  }
  return { state, db }
}
const okPush = () => { const sent = []; return { sent, push: { send: async (m) => { sent.push(m); return m.map(() => ({ status: 'ok' })) } } } }
const R = (o) => ({ id: 'r1', user_id: U1, kind: 'task', title: 'Pay rent', remind_date: '2026-11-02', remind_time: '09:00', repeat: 'none', active: true, last_fired_on: null, ...o })
const IST = { timezone: 'Asia/Kolkata', notification_prefs: {} }
const tok = (n, user = U1) => ({ user_id: user, token: `ExpoPushToken[${n}]` })
// 09:00 IST on 2 Nov 2026 is 03:30 UTC.
const T_0930_IST = Date.parse('2026-11-02T03:30:00Z')

describe('send-reminders pipeline', () => {
  it('fires a due reminder: saves the notification (dedupe key + link), pushes to every device, then advances the reminder', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('a'), tok('b')] })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(1)
    expect(state.notifications[0]).toMatchObject({ kind: 'task', title: 'Pay rent', link: '/planner', dedupe_key: 'reminder:r1:2026-11-02' })
    expect(sent.flat().map((m) => m.to)).toEqual(['ExpoPushToken[a]', 'ExpoPushToken[b]'])
    expect(sent[0][0]).toMatchObject({ title: 'Pay rent', channelId: 'reminders', sound: 'default', data: { kind: 'task', link: '/planner', notificationId: 'n1' } })
    expect(state.reminders[0]).toMatchObject({ active: false, last_fired_on: '2026-11-02' })
    expect(stats).toMatchObject({ checked: 1, fired: 1, pushed: 2, pushErrors: 0 })
  })
  it("one user's unknown time zone falls back to the default and never stops everyone else's reminders", async () => {
    const reminders = [R({ id: 'bad', user_id: U2 }), R({ id: 'good', user_id: U1 })]
    const settings = { [U1]: IST, [U2]: { timezone: 'Mars/Olympus_Mons', notification_prefs: {} } }
    const { state, db } = fakeDb({ reminders, settings, tokens: [tok('a', U1), tok('b', U2)] })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications.map((n) => n.user_id).sort()).toEqual([U1, U2].sort()) // the bad zone is read as Asia/Kolkata
    expect(sent.flat()).toHaveLength(2)
    expect(stats).toMatchObject({ fired: 2, failed: 0 })
  })
  it('a reminder that fails to save is counted and skipped; the rest still fire and push', async () => {
    const { state, db } = fakeDb({ reminders: [R({ id: 'boom', user_id: U2 }), R({ id: 'ok', user_id: U1 })], settings: { [U1]: IST, [U2]: IST }, tokens: [tok('a', U1)] })
    const insert = db.insertNotification
    db.insertNotification = async (row) => (row.user_id === U2 ? Promise.reject(new Error('db down')) : insert(row))
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(stats).toMatchObject({ fired: 1, failed: 1, pushed: 1 })
    expect(sent.flat().map((m) => m.to)).toEqual(['ExpoPushToken[a]'])
    expect(state.reminders.find((r) => r.id === 'boom').active).toBe(true) // not advanced: tried again next minute
  })
  it('does nothing before the reminder time', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('a')] })
    const { sent, push } = okPush()
    await runReminders({ db, push, core, nowMs: T_0930_IST - 60_000 })
    expect(state.notifications).toHaveLength(0)
    expect(sent).toHaveLength(0)
    expect(state.reminders[0].active).toBe(true)
  })
  it("uses each user's own timezone for the same wall-clock reminder", async () => {
    const reminders = [R({ id: 'ist', user_id: U1 }), R({ id: 'la', user_id: U2 })]
    const settings = { [U1]: IST, [U2]: { timezone: 'America/Los_Angeles', notification_prefs: {} } }
    // 03:30Z: 09:00 in Kolkata, but still the evening of 1 Nov in Los Angeles → only U1 is due.
    const a = fakeDb({ reminders, settings, tokens: [tok('i', U1), tok('l', U2)] })
    await runReminders({ db: a.db, push: okPush().push, core, nowMs: T_0930_IST })
    expect(a.state.notifications.map((n) => n.user_id)).toEqual([U1])
    // 17:05Z: 22:35 IST (same day, long past) and 09:05 PST (UTC-8 in November) → U2 now fires, U1 does not repeat.
    await runReminders({ db: a.db, push: okPush().push, core, nowMs: Date.parse('2026-11-02T17:05:00Z') })
    expect(a.state.notifications.map((n) => n.user_id)).toEqual([U1, U2])
    // 16:55Z is 08:55 PST: not yet.
    const b = fakeDb({ reminders: [R({ user_id: U2 })], settings, tokens: [] })
    await runReminders({ db: b.db, push: okPush().push, core, nowMs: Date.parse('2026-11-02T16:55:00Z') })
    expect(b.state.notifications).toHaveLength(0)
  })
  it('a user with notifications switched off for that kind gets no notification or push, but the reminder still advances', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: { timezone: 'Asia/Kolkata', notification_prefs: { task: false } } }, tokens: [tok('a')] })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(0)
    expect(sent).toHaveLength(0)
    expect(state.reminders[0].active).toBe(false)
    expect(stats.skippedByPrefs).toBe(1)
  })
  it('is idempotent: running twice in the same minute notifies once; an already-notified day is not pushed again', async () => {
    const { state, db } = fakeDb({ reminders: [R({ repeat: 'daily' })], settings: { [U1]: IST }, tokens: [tok('a')] })
    const { sent, push } = okPush()
    await runReminders({ db, push, core, nowMs: T_0930_IST })
    await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(1)
    expect(sent.flat()).toHaveLength(1)
    // The web app already created today's notification, then this job runs: duplicate → no second push.
    const d = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('a')] })
    d.state.notifications.push({ id: 'web', user_id: U1, dedupe_key: 'reminder:r1:2026-11-02' })
    const p = okPush()
    const stats = await runReminders({ db: d.db, push: p.push, core, nowMs: T_0930_IST })
    expect(stats).toMatchObject({ fired: 0, duplicates: 1, pushed: 0 })
    expect(p.sent).toHaveLength(0)
    expect(d.state.reminders[0].active).toBe(false)
  })
  it('repeating reminders move to their next date', async () => {
    const { state, db } = fakeDb({ reminders: [R({ repeat: 'weekly' })], settings: { [U1]: IST } })
    await runReminders({ db, push: okPush().push, core, nowMs: T_0930_IST })
    expect(state.reminders[0]).toMatchObject({ active: true, remind_date: '2026-11-09', last_fired_on: '2026-11-02' })
  })
  it('a missed reminder (app/server was down) still fires late, once', async () => {
    const { state, db } = fakeDb({ reminders: [R({ remind_date: '2026-10-30' })], settings: { [U1]: IST }, tokens: [tok('a')] })
    await runReminders({ db, push: okPush().push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(1)
    expect(state.notifications[0].dedupe_key).toBe('reminder:r1:2026-11-02')
  })
  it('saves the notification even when the user has no devices registered', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [] })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(1)
    expect(sent).toHaveLength(0)
    expect(stats).toMatchObject({ fired: 1, pushed: 0 })
  })
  it('removes tokens Expo says are dead, keeps others, and survives a failing push service', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('dead'), tok('good'), tok('flaky')] })
    const push = { send: async (m) => m.map((x) => (x.to.includes('dead') ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : x.to.includes('flaky') ? { status: 'error', details: { error: 'MessageRateExceeded' } } : { status: 'ok' })) }
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.deleted).toEqual(['ExpoPushToken[dead]'])
    expect(state.tokens.map((t) => t.token).sort()).toEqual(['ExpoPushToken[flaky]', 'ExpoPushToken[good]'])
    expect(stats).toMatchObject({ pushed: 1, pushErrors: 2, tokensRemoved: 1 })
    const down = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('a')] })
    const s2 = await runReminders({ db: down.db, push: { send: async () => { throw new Error('Expo down') } }, core, nowMs: T_0930_IST })
    expect(down.state.notifications).toHaveLength(1) // the inbox row is the source of truth
    expect(s2.pushErrors).toBe(1)
  })
  it('sends in batches of at most 100', async () => {
    const reminders = Array.from({ length: 3 }, (_, i) => R({ id: `r${i}`, title: `T${i}` }))
    const tokens = Array.from({ length: 84 }, (_, i) => tok(`d${i}`)) // 3 notifications × 84 devices = 252 messages
    const { db } = fakeDb({ reminders, settings: { [U1]: IST }, tokens })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(sent.map((b) => b.length)).toEqual([100, 100, 52])
    expect(stats.pushed).toBe(252)
  })
  it('carries the priority and note into the notification and records when the reminder was due', async () => {
    const { state, db } = fakeDb({ reminders: [R({ priority: 'high', body: 'Bring the receipt' })], settings: { [U1]: IST }, tokens: [tok('a')] })
    const { sent, push } = okPush()
    await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(state.notifications[0]).toMatchObject({ priority: 'high', body: 'Bring the receipt', due_at: '2026-11-02T03:30:00.000Z' })
    expect(sent[0][0]).toMatchObject({ body: 'Bring the receipt', data: { priority: 'high' } })
    // a reminder from three days ago fires late but keeps the time it was meant for, so the app can show it as missed
    const late = fakeDb({ reminders: [R({ remind_date: '2026-10-30' })], settings: { [U1]: IST } })
    await runReminders({ db: late.db, push: okPush().push, core, nowMs: T_0930_IST })
    expect(late.state.notifications[0].due_at).toBe('2026-10-30T03:30:00.000Z')
  })
  it('quiet hours keep the notification in the inbox but do not push it, unless it is urgent and allowed', async () => {
    const quiet = (extra = {}) => ({ [U1]: { ...IST, notification_settings: { quiet: { enabled: true, from: '08:00', to: '10:00', ...extra } } } }) // 09:00 IST is inside
    const a = fakeDb({ reminders: [R()], settings: quiet(), tokens: [tok('a')] })
    const pa = okPush()
    const sa = await runReminders({ db: a.db, push: pa.push, core, nowMs: T_0930_IST })
    expect(a.state.notifications).toHaveLength(1)
    expect(pa.sent).toHaveLength(0)
    expect(sa).toMatchObject({ fired: 1, quietHeld: 1, pushed: 0 })
    expect(a.state.reminders[0].active).toBe(false) // it still counts as fired
    const b = fakeDb({ reminders: [R({ priority: 'urgent' })], settings: quiet(), tokens: [tok('a')] })
    const pb = okPush()
    await runReminders({ db: b.db, push: pb.push, core, nowMs: T_0930_IST })
    expect(pb.sent.flat()).toHaveLength(1) // urgent breaks through by default
    const c = fakeDb({ reminders: [R({ priority: 'urgent' })], settings: quiet({ allow_urgent: false }), tokens: [tok('a')] })
    const pc = okPush()
    await runReminders({ db: c.db, push: pc.push, core, nowMs: T_0930_IST })
    expect(pc.sent).toHaveLength(0)
    // outside the window it is pushed as usual
    const d = fakeDb({ reminders: [R()], settings: { [U1]: { ...IST, notification_settings: { quiet: { enabled: true, from: '22:00', to: '07:00' } } } }, tokens: [tok('a')] })
    const pd = okPush()
    await runReminders({ db: d.db, push: pd.push, core, nowMs: T_0930_IST })
    expect(pd.sent.flat()).toHaveLength(1)
  })
  it('falls back to IST when a user has no settings row yet', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: {}, tokens: [] })
    await runReminders({ db, push: okPush().push, core, nowMs: T_0930_IST })
    expect(state.notifications).toHaveLength(1)
  })
})

describe('Edge Function shared code stays in sync with the app packages', () => {
  it('supabase/functions/_shared copies equal their sources (run `node scripts/sync-function-core.mjs`)', () => {
    for (const [file, content] of expected()) expect(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'), file).toBe(content)
  })
})


describe('send-reminders: the "not logged today" nudge', () => {
  const T_2005_IST = Date.parse('2026-11-02T14:35:00Z') // 20:05 in Kolkata, 5 minutes after the default evening time
  const DAY = '2026-11-02'
  const txn = (d, o = {}) => ({ user_id: U1, txn_date: d, recurring_rule_id: null, ...o })

  /** fakeDb plus the four methods the nudge needs. `rows` are what the person logged; `lock` is their user_security row. */
  function nudgeDb({ rows = {}, settings = { [U1]: IST }, tokens = [tok('a')], lock, notified = [] } = {}) {
    const { state, db } = fakeDb({ reminders: [], settings, tokens })
    const calls = { rows: 0 }
    Object.assign(db, {
      listPushUserIds: async () => [...new Set(state.tokens.map((t) => t.user_id))],
      listSecurity: async (ids) => new Map(ids.filter((id) => lock?.[id]).map((id) => [id, lock[id]])),
      notifiedKeys: async (ids, keys) => new Set(notified.filter((n) => ids.includes(n.user_id) && keys.includes(n.key)).map((n) => `${n.user_id}|${n.key}`)),
      listLogRows: async () => { calls.rows++; return { transactions: rows.transactions ?? [], food: rows.food ?? [], health: rows.health ?? [] } },
    })
    return { state, db, calls }
  }
  const run = (db, nowMs = T_2005_IST) => { const p = okPush(); return runReminders({ db, push: p.push, core, nowMs }).then((stats) => ({ stats, sent: p.sent })) }
  const missing = { transactions: [txn('2026-11-01')] } // logged expenses yesterday, nothing today

  it('raises the nudge in the evening window, saves it with its key, and pushes it to the phone', async () => {
    const { state, db } = nudgeDb({ rows: missing })
    const { stats, sent } = await run(db)
    expect(stats.logNudges).toBe(1)
    expect(state.notifications).toHaveLength(1)
    expect(state.notifications[0]).toMatchObject({ user_id: U1, kind: 'habit', title: 'Log today’s expenses', link: '/finance', dedupe_key: `src:log:${DAY}` })
    expect(sent.flat()).toEqual([expect.objectContaining({ to: 'ExpoPushToken[a]', title: 'Log today’s expenses', data: expect.objectContaining({ link: '/finance', kind: 'habit' }) })])
  })

  it('does nothing before the evening time or after the 15 minute window, and never queries their logs then', async () => {
    for (const at of ['2026-11-02T14:29:00Z', '2026-11-02T14:45:00Z']) {
      const { state, db, calls } = nudgeDb({ rows: missing })
      const { stats } = await run(db, Date.parse(at))
      expect(stats.logNudges).toBe(0)
      expect(state.notifications).toEqual([])
      expect(calls.rows).toBe(0)
    }
  })

  it('says nothing when it was logged today, or already raised (by the web app) for the day', async () => {
    const logged = nudgeDb({ rows: { transactions: [txn('2026-11-01'), txn(DAY)] } })
    expect((await run(logged.db)).stats.logNudges).toBe(0)
    const web = nudgeDb({ rows: missing, notified: [{ user_id: U1, key: `src:log:${DAY}` }] })
    const r = await run(web.db)
    expect(r.stats.logNudges).toBe(0)
    expect(web.calls.rows).toBe(0) // the key already exists: no data is read
    expect(r.sent).toEqual([])
  })

  it('never reads a locked module, even though the server could', async () => {
    const lockedFinance = nudgeDb({ rows: missing, lock: { [U1]: { app_lock_enabled: true, lock_scope: 'app', locked_modules: [] } } }) // the whole-app lock closes Finance
    expect((await run(lockedFinance.db)).stats.logNudges).toBe(0)
    const modules = nudgeDb({ rows: missing, lock: { [U1]: { app_lock_enabled: true, lock_scope: 'modules', locked_modules: ['finance'] } } })
    expect((await run(modules.db)).stats.logNudges).toBe(0)
    const other = nudgeDb({ rows: missing, lock: { [U1]: { app_lock_enabled: true, lock_scope: 'modules', locked_modules: ['health'] } } })
    expect((await run(other.db)).stats.logNudges).toBe(1) // a different module's lock does not matter
    const off = nudgeDb({ rows: missing, lock: { [U1]: { app_lock_enabled: false, lock_scope: 'app', locked_modules: [] } } })
    expect((await run(off.db)).stats.logNudges).toBe(1)
  })

  it('respects the switch, Smart notifications and the Habits category, and only considers people with a phone', async () => {
    const off = (s) => nudgeDb({ rows: missing, settings: { [U1]: { ...IST, ...s } } })
    expect((await run(off({ notification_settings: { log_nudge: false } }).db)).stats.logNudges).toBe(0)
    expect((await run(off({ notification_settings: { smart: false } }).db)).stats.logNudges).toBe(0)
    expect((await run(off({ notification_prefs: { habit: false } }).db)).stats.logNudges).toBe(0)
    expect((await run(nudgeDb({ rows: missing, tokens: [] }).db)).stats.logNudges).toBe(0)
  })

  it('follows each person’s own time zone and evening time', async () => {
    // 20:05 in Kolkata is 08:35 in New York: not their evening. A 21:00 evening time is not reached yet in Kolkata either.
    const ny = nudgeDb({ rows: missing, settings: { [U1]: { timezone: 'America/New_York', notification_prefs: {} } } })
    expect((await run(ny.db)).stats.logNudges).toBe(0)
    const late = nudgeDb({ rows: missing, settings: { [U1]: { ...IST, notification_settings: { evening: '21:00' } } } })
    expect((await run(late.db)).stats.logNudges).toBe(0)
    expect((await run(late.db, Date.parse('2026-11-02T15:31:00Z'))).stats.logNudges).toBe(1) // 21:01 in Kolkata
  })

  it('keeps the notification in the inbox but does not push it during quiet hours', async () => {
    const quiet = { notification_settings: { quiet: { enabled: true, from: '19:00', to: '07:00', allow_urgent: true } } }
    const { state, db } = nudgeDb({ rows: missing, settings: { [U1]: { ...IST, ...quiet } } })
    const { stats, sent } = await run(db)
    expect(state.notifications).toHaveLength(1)
    expect(stats).toMatchObject({ logNudges: 1, quietHeld: 1, pushed: 0 })
    expect(sent).toEqual([])
  })

  it('raises it once: the next minute finds the key and does not repeat', async () => {
    const { state, db } = nudgeDb({ rows: missing })
    await run(db)
    const again = await run(db, T_2005_IST + 60_000)
    expect(state.notifications).toHaveLength(1)
    expect(again.stats.logNudges).toBe(0)
  })

  it('a failure in the nudge never loses the reminders already saved', async () => {
    const { state, db } = fakeDb({ reminders: [R()], settings: { [U1]: IST }, tokens: [tok('a')] })
    Object.assign(db, { listPushUserIds: async () => { throw new Error('boom') }, listSecurity: async () => new Map(), notifiedKeys: async () => new Set(), listLogRows: async () => ({}) })
    const { sent, push } = okPush()
    const stats = await runReminders({ db, push, core, nowMs: T_0930_IST })
    expect(stats).toMatchObject({ fired: 1, pushed: 1, failed: 1, logNudges: 0 })
    expect(state.notifications).toHaveLength(1)
    expect(sent.flat()).toHaveLength(1)
  })
})
