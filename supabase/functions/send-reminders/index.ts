// Supabase Edge Function (Deno). Runs every minute (see docs/NATIVE.md): turns due reminders and calendar alerts into notifications, adds the evening
// "you have not logged today" nudge and the smart notifications (tasks due, bills, habits left, interviews…), and pushes them to the user's devices via
// Expo. Deploy with:  supabase functions deploy send-reminders --no-verify-jwt
// Required secrets (supabase secrets set …): CRON_SECRET. Optional: EXPO_ACCESS_TOKEN (if "enhanced push security" is on).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions by Supabase itself and never leave the server.
import { createClient } from '@supabase/supabase-js'
import { runReminders } from './logic.js'
import { afterFire, dueReminders, reminderNotification } from '../_shared/reminders.js'
import { alertNotification, dueCalendarAlerts } from '../_shared/auto/calendarAlerts.js'
import * as sources from '../_shared/auto/notificationSources.js'
import { healthLogsWithDrinks } from '../_shared/auto/nutrition.js'
import { categoryEnabled, deliveryMessages, mayInterrupt, notificationSettings } from '../_shared/notifications.js'
import { loggingCandidates, logNudgeEnabled } from '../_shared/logNudge.js'
import { addDays, monthEnd, monthStart, timeStrInTz, todayStr, weekday } from '../_shared/utils/index.ts'

/** What a request to the database comes back with. */
interface Answer { data: unknown; error: { message: string } | null }
/** A row with the columns asked for. What is in them is up to the shared rules, which are plain JavaScript. */
interface Row { user_id: string; [column: string]: unknown }
/** A query that can still be cut into pages. */
interface Pageable { order(column: string): { range(from: number, to: number): PromiseLike<Answer> } }

const timingSafeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET')
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!secret || !timingSafeEqual(given, secret)) return new Response('unauthorized', { status: 401 }) // fails closed when unset

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const must = (r: Answer) => { if (r.error) throw new Error(r.error.message); return r.data }

  // PostgREST returns at most 1000 rows per request (max_rows): page through every active reminder, in a stable order, or the same
  // first 1000 would come back every minute and other people's reminders would never fire. Id lists go in the URL, so they are sliced.
  const PAGE = 1000
  const SLICE = 200
  const slices = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / SLICE) }, (_, i) => ids.slice(i * SLICE, (i + 1) * SLICE))
  // Every column here has been in the table since 0001 (the notification ones since 0003 and 0013): reminders need this read, so a column that a project
  // does not have yet would stop them too.
  const SETTINGS = 'user_id,timezone,notification_prefs,notification_settings,week_starts_on,workout_plan,monthly_budget_paise,currency,water_goal_ml,habit_prefs'
  const db = {
    listActiveReminders: async (maxDate: string) => {
      const all: Row[] = []
      for (let from = 0; ; from += PAGE) {
        const page = must(await sb.from('reminders').select('*').eq('active', true).lte('remind_date', maxDate).order('id').range(from, from + PAGE - 1)) as Row[]
        all.push(...page)
        if (page.length < PAGE) return all
      }
    },
    listSettings: async (ids: string[]) => {
      const rows: Row[] = []
      for (const part of slices(ids)) rows.push(...(must(await sb.from('user_settings').select(SETTINGS).in('user_id', part)) as Row[]))
      return new Map(rows.map((r) => [r.user_id, r]))
    },
    insertNotification: async (row: Record<string, unknown>) => {
      const { data, error } = await sb.from('notifications').insert(row).select().single()
      if (error) { if (error.code === '23505') return null; throw new Error(error.message) } // duplicate dedupe_key: already notified
      return data
    },
    updateReminder: async (id: string, patch: Record<string, unknown>) => { must(await sb.from('reminders').update(patch).eq('id', id).select('id')) },
    listTokens: async (ids: string[]) => {
      const rows: { user_id: string; token: string }[] = []
      for (const part of slices(ids)) rows.push(...(must(await sb.from('device_push_tokens').select('user_id,token').in('user_id', part)) as typeof rows))
      return rows
    },
    deleteTokens: async (tokens: string[]) => { must(await sb.from('device_push_tokens').delete().in('token', tokens).select('id')) },

    // --- calendar alerts (see packages/core/src/calendarAlerts.js): the rows that could have an alert due now. This only narrows the read; whether one is
    // really due is decided by the shared rules. The longest alert is four weeks before, and a date can be a day or two off in another time zone.
    listCalendarAlertRows: async (nowMs: number) => {
      const iso = (days: number) => new Date(nowMs + days * 86_400_000).toISOString()
      const from = iso(-2), to = iso(30), fromDay = from.slice(0, 10), toDay = to.slice(0, 10)
      const all = async (query: () => Pageable) => {
        const rows: Row[] = []
        for (let at = 0; ; at += PAGE) {
          const page = must(await query().order('id').range(at, at + PAGE - 1)) as Row[]
          rows.push(...page)
          if (page.length < PAGE) return rows
        }
      }
      const eventColumns = 'id,user_id,title,category,priority,all_day,starts_at,ends_at,timezone,rrule,alert_minutes'
      const [tasks, single, series, exceptions] = await Promise.all([
        all(() => sb.from('tasks').select('id,user_id,title,category,priority,status,due_date,start_time,end_time,recurrence,alert_minutes')
          .neq('alert_minutes', '{}').in('status', ['pending', 'in_progress']).gte('due_date', fromDay).lte('due_date', toDay)),
        all(() => sb.from('calendar_events').select(eventColumns).neq('alert_minutes', '{}').is('rrule', null).gte('starts_at', from).lte('starts_at', to)),
        all(() => sb.from('calendar_events').select(eventColumns).neq('alert_minutes', '{}').not('rrule', 'is', null).lte('starts_at', to)),
        all(() => sb.from('calendar_event_exceptions').select('id,user_id,event_id,occurrence_date,status,title,category,priority,all_day,starts_at,ends_at,alert_minutes')
          .or(`and(occurrence_date.gte.${fromDay},occurrence_date.lte.${toDay}),and(starts_at.gte.${from},starts_at.lte.${to})`)),
      ])
      // An occurrence can have an alert that its series does not have: those series are read by id.
      const events = [...single, ...series]
      const have = new Set(events.map((e) => e.id))
      const missing = [...new Set(exceptions.filter((x) => x.status === 'modified' && !have.has(x.event_id)).map((x) => x.event_id))] as string[]
      for (const part of slices(missing)) events.push(...(must(await sb.from('calendar_events').select(eventColumns).in('id', part)) as Row[]))
      return { tasks, events, exceptions }
    },

    // --- the "not logged today" nudge (see logNudge.js). Only people with a phone registered, only the columns it needs.
    listPushUserIds: async () => {
      const ids = new Set<string>()
      for (let from = 0; ; from += PAGE) {
        const page = must(await sb.from('device_push_tokens').select('user_id').order('id').range(from, from + PAGE - 1)) as { user_id: string }[]
        for (const r of page) ids.add(r.user_id)
        if (page.length < PAGE) return [...ids]
      }
    },
    listSecurity: async (ids: string[]) => {
      const rows: Row[] = []
      for (const part of slices(ids)) {
        let r: Answer = await sb.from('user_security').select('user_id,app_lock_enabled,lock_scope,locked_modules').in('user_id', part)
        // Before migration 0015 there is no lock_scope: the whole-app lock is the only kind then.
        if (r.error) r = await sb.from('user_security').select('user_id,app_lock_enabled').in('user_id', part)
        rows.push(...(must(r) as Row[]))
      }
      return new Map(rows.map((r) => [r.user_id, r]))
    },
    notifiedKeys: async (ids: string[], keys: string[]) => {
      const seen = new Set<string>()
      for (const part of slices(ids)) {
        for (const r of must(await sb.from('notifications').select('user_id,dedupe_key').in('user_id', part).in('dedupe_key', keys)) as Row[]) seen.add(`${r.user_id}|${r.dedupe_key}`)
      }
      return seen
    },
    listLogRows: async (ids: string[], fromDate: string) => {
      const pages = async (table: string, columns: string, dateColumn: string, part: string[]) => {
        const all: Row[] = []
        for (let from = 0; ; from += PAGE) {
          const page = must(await sb.from(table).select(columns).in('user_id', part).gte(dateColumn, fromDate).order('id').range(from, from + PAGE - 1)) as Row[]
          all.push(...page)
          if (page.length < PAGE) return all
        }
      }
      const out: Record<'transactions' | 'food' | 'health', Row[]> = { transactions: [], food: [], health: [] }
      for (const part of slices(ids)) {
        out.transactions.push(...await pages('transactions', 'id,user_id,txn_date,recurring_rule_id', 'txn_date', part))
        out.food.push(...await pages('food_logs', 'id,user_id,log_date', 'log_date', part))
        out.health.push(...await pages('health_logs', 'id,user_id,log_date,sleep_minutes,weight_kg,mood,energy_level,water_ml,steps', 'log_date', part))
      }
      return out
    },

    // --- smart notifications (see smart.js, which says what to read): the matching rows of these people, in the order the apps list them.
    readRows: async ({ table, columns, ids, filters }: { table: string; columns: string; ids: string[]; filters: [string, string, unknown][] }) => {
      const all: Row[] = []
      for (const part of slices(ids)) {
        for (let from = 0; ; from += PAGE) {
          let query = sb.from(table).select(columns).in('user_id', part)
          for (const [operator, column, value] of filters) query = query.filter(column, operator, value)
          const page = must(await query.order('created_at').order('id').range(from, from + PAGE - 1)) as Row[]
          all.push(...page)
          if (page.length < PAGE) break
        }
      }
      return all
    },
    // Up to when the last run dealt with them, from its own report below. null when that is not known: then the job looks back over its whole window.
    lastSmartAt: async () => {
      try {
        const [run] = must(await sb.from('job_runs').select('detail').eq('job', 'send-reminders').order('started_at', { ascending: false }).limit(1)) as { detail: string }[]
        return Date.parse(JSON.parse(run.detail).smartAt) || null
      } catch {
        return null
      }
    },
  }
  const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN')
  const push = {
    send: async (messages: unknown[]) => {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}) },
        body: JSON.stringify(messages),
      })
      if (!res.ok) throw new Error(`Expo push ${res.status}`)
      return (await res.json()).data
    },
  }

  // System Health shows when this job last ran and whether it failed (migration 0027). Best effort: reporting must never change the job's result. The next run
  // reads `smartAt` from here (see lastSmartAt).
  const t0 = Date.now()
  const report = async (status: 'ok' | 'error', detail: string, error: string) => {
    try { await sb.rpc('record_job_run', { p_job: 'send-reminders', p_status: status, p_duration_ms: Date.now() - t0, p_detail: detail, p_error: error }) } catch { /* the migration may not be applied yet */ }
  }
  const core = {
    ...sources, healthLogsWithDrinks, addDays, monthEnd, monthStart, weekday, timeStrInTz, todayStr,
    afterFire, dueReminders, reminderNotification, dueCalendarAlerts, alertNotification, loggingCandidates, logNudgeEnabled,
    categoryEnabled, deliveryMessages, mayInterrupt, notificationSettings,
  }
  try {
    const stats = await runReminders({ db, push, core })
    await report('ok', JSON.stringify(stats).slice(0, 280), '')
    return new Response(JSON.stringify(stats), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    await report('error', '', (e as Error).message.slice(0, 280))
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
})
