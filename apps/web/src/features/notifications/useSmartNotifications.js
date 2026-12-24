import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { useEffect, useRef } from 'react'
import {
  dueCandidates,
  sourceCandidates,
  SOURCE_CLIENT_GRACE_MS,
  SOURCE_KINDS,
  SOURCE_MODULES,
  SOURCE_TABLES,
  sourceTables,
  staleSources,
} from '@lifetrack/core/notificationSources'
import { categoryEnabled } from '@lifetrack/core/notifications'
import { dateStrInTz } from '@lifetrack/utils'
import * as store from '@/hooks/store'
import { markNotificationRead, raiseNotification, refreshNotification } from '@/services/api'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useNotificationSettings } from './useNotificationSettings'

const TICK_MS = 60_000
// The first check waits a moment, so loading the tables it reads (tasks, habits, transactions…) does not compete with what the page you opened needs.
const START_DELAY_MS = 2_000
// Finishing a task or ticking a habit takes its notification down (or updates it) this long after the change, without waiting for the next tick.
const SETTLE_DELAY_MS = 1_000
const SETTLE_TABLES = new Set(['tasks', 'habits', 'habit_logs', 'habit_pauses', 'workouts', 'routines', 'recurring_rules'])
const DONE_MEMORY_MS = 7 * 86_400_000

const memory = (uid) => `lifetrack:raised:${uid}`
function readRaised(uid) {
  try {
    return JSON.parse(localStorage.getItem(memory(uid))) ?? {}
  } catch {
    return {}
  }
}
function writeRaised(uid, raised, nowMs) {
  const live = Object.fromEntries(Object.entries(raised).filter(([, expires]) => expires > nowMs)) // a key that has expired can never come due again
  try {
    localStorage.setItem(memory(uid), JSON.stringify(live))
  } catch {
    /* only costs a retry */
  }
  return live
}

/**
 * While LifeTrack is open: turns what is happening in your other modules into notifications (see packages/core/src/notificationSources.js for what
 * and when). It reads the same rows the screens do and only loads the tables for categories you have not switched off.
 *  - Every notification has a key that names what it is about and which day, and the key is unique in the database. With the app open on a phone and
 *    a laptop, both try, one wins, nobody is told twice.
 *  - The send-reminders server job raises the same ones under the same keys, and pushes them to the phone. It goes first: this hook waits two minutes.
 *  - A device also remembers the keys it has raised, so deleting a notification from the history does not bring it back on the next refresh.
 *  - A category whose tables have not loaded (or failed to) is skipped, not treated as empty: an unloaded habit log must never read as "nothing done".
 *  - A notification that says how things stand ("3 overdue tasks") is brought up to date, or marked read once there is nothing left (staleSources).
 *    It is marked read once: if you mark it unread again it stays that way on this device.
 */
export function useSmartNotifications() {
  const { settings, prefs, tz, userId, userSettings } = useNotificationSettings()
  const { isLocked } = useModuleLocks()
  const locked = { health: isLocked('health'), nutrition: isLocked('nutrition'), finance: isLocked('finance') }
  const healthLocked = locked.health
  // A module locked by name is not told about, and its hidden rows are not "nothing left". (Health still says bedtime and winding down, by the clock alone.)
  const shut = SOURCE_KINDS.filter((k) => k !== 'health' && isLocked(SOURCE_MODULES[k]))
  const latest = useRef({})
  latest.current = { settings, prefs, tz, userSettings, healthLocked, locked, shut }
  const tables = sourceTables(prefs, settings).join(',')

  useEffect(() => {
    if (!userId || !tables) return undefined
    let busy = false
    let stopped = false
    const raised = readRaised(userId)
    /** What the rows say now, leaving out any category whose data is not all there. */
    const survey = () => {
      const { settings, prefs, tz, userSettings, healthLocked, locked, shut } = latest.current
      const usable = { ...prefs }
      // The "not logged today" nudge checks each module on its own below, so one locked or slow table does not silence the rest.
      for (const kind of SOURCE_KINDS)
        if (kind !== 'log' && (shut.includes(kind) || !SOURCE_TABLES[kind].every(store.isReady))) usable[kind] = false
      const peek = store.peek
      const rowsOf = (table, isLockedModule) => (isLockedModule || !store.isReady(table) ? null : peek(table))
      const nowMs = Date.now()
      const candidates = sourceCandidates(
        {
          tasks: peek('tasks'),
          habits: peek('habits'),
          habitLogs: peek('habit_logs'),
          habitPauses: store.isReady('habit_pauses') ? peek('habit_pauses') : [],
          workouts: peek('workouts'),
          routines: peek('routines'),
          interviews: peek('interview_events'),
          applications: peek('job_applications'),
          topics: peek('learning_topics'),
          recurringRules: peek('recurring_rules'),
          goals: peek('goals'),
          milestones: peek('milestones'),
          transactions: peek('transactions'),
          budgets: peek('budgets'),
          healthLogs: healthLocked
            ? null
            : healthLogsWithDrinks(peek('health_logs'), locked.nutrition || !store.isReady('water_logs') ? [] : peek('water_logs')),
          logData: {
            transactions: rowsOf('transactions', locked.finance),
            food: rowsOf('food_logs', locked.nutrition),
            health: rowsOf('health_logs', locked.health),
          },
        },
        { nowMs, tz, settings, prefs: usable, user: userSettings },
      )
      return { candidates, nowMs, today: dateStrInTz(nowMs, tz), prefs, tz }
    }

    /** Updates, or marks read, the notifications that no longer say what is true. */
    const settle = async ({ candidates, nowMs, today, prefs }) => {
      if (stopped || !store.isFresh('notifications')) return
      const kinds = SOURCE_KINDS.filter(
        (k) => k !== 'log' && !latest.current.shut.includes(k) && categoryEnabled(prefs, k) && SOURCE_TABLES[k].every(store.isFresh),
      )
      const { done, changed } = staleSources(store.peek('notifications'), candidates, { today, kinds })
      const jobs = changed.map(({ row, patch }) => refreshNotification(row, patch))
      for (const row of done) {
        if (raised[`done:${row.id}`]) continue
        raised[`done:${row.id}`] = nowMs + DONE_MEMORY_MS
        jobs.push(
          markNotificationRead(row).catch(() => delete raised[`done:${row.id}`]), // not saved: try again next tick
        )
      }
      await Promise.allSettled(jobs)
    }

    const remember = (nowMs) => {
      const live = writeRaised(userId, raised, nowMs)
      for (const k of Object.keys(raised)) if (!(k in live)) delete raised[k]
    }

    const run = async () => {
      if (busy || stopped) return
      busy = true
      try {
        const wanted = sourceTables(latest.current.prefs, latest.current.settings)
        // Habit pauses are optional (migration 0018): a missing table means "never paused", it must not hold back the habit nudge.
        const pausesToo = wanted.includes('habits') ? ['habit_pauses'] : []
        // So are the drinks (migration 0009): without them the water reminder goes by the daily log alone.
        const drinksToo = wanted.includes('health_logs') ? ['water_logs'] : []
        await Promise.all([...wanted, ...pausesToo, ...drinksToo, 'notifications'].map((t) => store.load(t)))
        if (stopped || !store.isReady('notifications')) return
        const now = survey()
        const { candidates, nowMs } = now
        await settle(now)
        const existing = new Set(store.peek('notifications').map((n) => n.dedupe_key))
        for (const c of dueCandidates(candidates, nowMs, SOURCE_CLIENT_GRACE_MS)) {
          if (raised[c.key]) continue
          if (existing.has(c.key)) {
            raised[c.key] = c.expiresMs
            continue
          }
          raised[c.key] = c.expiresMs // claim it first so an overlapping tick can't send a second
          try {
            await raiseNotification({
              key: c.key,
              kind: c.kind,
              title: c.title,
              body: c.body,
              link: c.link,
              priority: c.priority,
            })
          } catch {
            delete raised[c.key] // not saved: try again next tick
          }
        }
        remember(nowMs)
      } finally {
        busy = false
      }
    }
    let soon
    const off = store.onTableChange((table) => {
      if (!SETTLE_TABLES.has(table)) return
      clearTimeout(soon)
      soon = setTimeout(() => {
        const now = survey()
        void settle(now).then(() => remember(now.nowMs))
      }, SETTLE_DELAY_MS)
    })
    const first = setTimeout(run, START_DELAY_MS)
    const id = setInterval(run, TICK_MS)
    window.addEventListener('focus', run)
    return () => {
      stopped = true
      off()
      clearTimeout(soon)
      clearTimeout(first)
      clearInterval(id)
      window.removeEventListener('focus', run)
    }
  }, [userId, tables])
}
