// Runs the real Edge Function under Deno with the network stubbed. Run:  deno test --config deno.json --allow-env --allow-net --allow-read index.test.ts
import { assertEquals } from 'jsr:@std/assert@1'

const SB = 'https://project.supabase.co'
Deno.env.set('SUPABASE_URL', SB)
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role') // test value only
Deno.env.set('CRON_SECRET', 'cron-secret-123')

type Call = { method: string; url: string; body?: unknown }
const calls: Call[] = []
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } })

// Reminder due at 09:00 IST on 2 Nov 2026 (= 03:30Z); "now" is faked by stubbing Date.
let NOW = Date.parse('2026-11-02T03:30:00Z')
const RealDate = Date
class FakeDate extends RealDate {
  // deno-lint-ignore no-explicit-any
  constructor(...a: any[]) { super(...((a.length ? a : [NOW]) as [number])) }
  static override now() { return NOW }
}
// deno-lint-ignore no-explicit-any
;(globalThis as any).Date = FakeDate

const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = (init?.method ?? 'GET').toUpperCase()
  const body = init?.body ? JSON.parse(String(init.body)) : undefined
  calls.push({ method, url, body })
  if (url.startsWith(`${SB}/rest/v1/reminders`) && method === 'GET') return json([{ id: 'r1', user_id: 'u1', kind: 'task', title: 'Pay rent', remind_date: '2026-11-02', remind_time: '09:00', repeat: 'none', active: true, last_fired_on: null }])
  if (url.startsWith(`${SB}/rest/v1/user_settings`)) return json([{ user_id: 'u1', timezone: 'Asia/Kolkata', notification_prefs: {} }])
  if (url.startsWith(`${SB}/rest/v1/notifications`) && method === 'POST') return json({ id: 'n1', ...(body as Record<string, unknown>) }, 201)
  if (url.startsWith(`${SB}/rest/v1/reminders`) && method === 'PATCH') return json([{ id: 'r1' }])
  if (url.startsWith(`${SB}/rest/v1/device_push_tokens`) && method === 'GET') return json([{ user_id: 'u1', token: 'ExpoPushToken[abc]' }])
  if (url.startsWith(`${SB}/rest/v1/notifications`) && method === 'GET') return json([]) // no alert was raised before
  // Calendar: a task at 09:05 and a weekly event at 09:10 whose series has no alert, only this occurrence. The rules decide; the queries only narrow.
  if (url.startsWith(`${SB}/rest/v1/tasks`)) return json([{ id: 't1', user_id: 'u1', title: 'Call bank', category: 'Finance', priority: 'high', status: 'pending', due_date: '2026-11-02', start_time: '09:05:00', end_time: '09:30:00', recurrence: 'none', alert_minutes: [5] }])
  if (url.startsWith(`${SB}/rest/v1/calendar_event_exceptions`)) return json([{ id: 'x1', user_id: 'u1', event_id: 'e1', occurrence_date: '2026-11-02', status: 'modified', title: null, category: null, priority: null, all_day: null, starts_at: null, ends_at: null, alert_minutes: [10] }])
  if (url.startsWith(`${SB}/rest/v1/calendar_events`)) return json(url.includes('id=in.') ? [{ id: 'e1', user_id: 'u1', title: 'Standup', category: 'personal', priority: 'medium', all_day: false, starts_at: '2026-10-26T03:40:00Z', ends_at: '2026-10-26T04:00:00Z', timezone: 'Asia/Kolkata', rrule: { freq: 'weekly' }, alert_minutes: [] }] : [])
  if (url === 'https://exp.host/--/api/v2/push/send') return json({ data: (body as unknown[]).map(() => ({ status: 'ok' })) })
  // Smart notifications: a bill, a topic to revise and an interview an hour after the morning time. Everything else is empty.
  if (url.startsWith(`${SB}/rest/v1/job_runs`)) return json([{ detail: JSON.stringify({ smart: 0, smartAt: '2026-11-02T02:29:00.000Z' }) }])
  if (url.startsWith(`${SB}/rest/v1/interview_events`)) return json(NOW < Date.parse('2026-11-02T03:30:00Z') ? [{ id: 'i1', user_id: 'u1', application_id: 'a1', round_name: 'Round 2', scheduled_at: '2026-11-02T03:30:00+00:00', status: 'scheduled', updated_at: '2026-10-20T00:00:00+00:00' }] : [])
  if (url.startsWith(`${SB}/rest/v1/job_applications`)) return json(url.includes('id=in.') ? [{ id: 'a1', user_id: 'u1', company: 'Acme', status: 'interview', followup_date: null, created_at: '2026-10-01T00:00:00+00:00' }] : [])
  if (url.startsWith(`${SB}/rest/v1/recurring_rules`)) return json([{ id: 'b1', user_id: 'u1', type: 'expense', amount_paise: 1500000, category: 'Bills', note: 'Rent', frequency: 'monthly', next_date: '2026-11-02', end_date: null, active: true, created_at: '2026-10-01T00:00:00+00:00' }])
  if (url.startsWith(`${SB}/rest/v1/learning_topics`)) return json([{ id: 'l1', user_id: 'u1', name: 'Graphs', revision_dates: ['2026-11-02'], archived: false, created_at: '2026-10-01T00:00:00+00:00' }])
  if (url.startsWith(`${SB}/rest/v1/rpc/record_job_run`)) return new Response(null, { status: 204 })
  if (url.startsWith(`${SB}/rest/v1/`) && method === 'GET') return json([])
  return realFetch(input, init)
}) as typeof fetch

await import('./index.ts') // starts Deno.serve on the default port; we call its handler through a local request below
const port = 8000

Deno.test('rejects requests without the cron secret (fails closed)', async () => {
  const noAuth = await realFetch(`http://localhost:${port}/`, { method: 'POST' })
  assertEquals(noAuth.status, 401); await noAuth.body?.cancel()
  const wrong = await realFetch(`http://localhost:${port}/`, { method: 'POST', headers: { Authorization: 'Bearer nope' } })
  assertEquals(wrong.status, 401); await wrong.body?.cancel()
})

Deno.test('fires a due reminder end to end: REST queries, notification insert, reminder advance, Expo push', async () => {
  const res = await realFetch(`http://localhost:${port}/`, { method: 'POST', headers: { Authorization: 'Bearer cron-secret-123' } })
  const stats = await res.json()
  assertEquals(res.status, 200)
  assertEquals(stats, { checked: 1, fired: 1, skippedByPrefs: 0, duplicates: 0, quietHeld: 0, pushed: 3, pushErrors: 0, tokensRemoved: 0, failed: 0, calendarAlerts: 2, logNudges: 0, smart: 0, smartAt: '2026-11-02T03:30:00.000Z' })

  const insert = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/notifications'))!
  assertEquals(insert.body, { user_id: 'u1', kind: 'task', title: 'Pay rent', body: '', priority: 'normal', link: '/planner', due_at: '2026-11-02T03:30:00.000Z', dedupe_key: 'reminder:r1:2026-11-02' })
  const patch = calls.find((c) => c.method === 'PATCH')!
  assertEquals(patch.body, { last_fired_on: '2026-11-02', active: false })
  assertEquals(calls.some((c) => c.url.includes('active=eq.true') && c.url.includes('remind_date=lte.2026-11-03')), true)
  const expo = calls.find((c) => c.url.includes('exp.host'))!
  assertEquals((expo.body as { to: string }[])[0].to, 'ExpoPushToken[abc]')
  assertEquals((expo.body as { data: { link: string } }[])[0].data.link, '/planner')
  // Calendar alerts go through the same insert and the same push.
  const alerts = calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/notifications')).slice(1).map((c) => c.body as Record<string, string>)
  assertEquals(alerts.map((a) => [a.title, a.kind, a.dedupe_key]).sort(), [
    ['Call bank is due in 5 minutes', 'event', 'cal:task:t1:2026-11-02:5@2026-11-02T03:35Z'],
    ['Standup starts in 10 minutes', 'event', 'cal:event:e1:2026-11-02:10@2026-11-02T03:40Z'],
  ])
  assertEquals((expo.body as { title: string }[]).length, 3)
  const read = (table: string) => calls.filter((c) => c.method === 'GET' && c.url.includes(`/rest/v1/${table}?`)).map((c) => decodeURIComponent(c.url))
  assertEquals(read('tasks')[0].includes('alert_minutes=neq.{}') && read('tasks')[0].includes('due_date=gte.2026-10-31') && read('tasks')[0].includes('due_date=lte.2026-12-02'), true)
  assertEquals(read('calendar_events').length, 3) // one-off events, series, and the series of the changed occurrence
  assertEquals(read('calendar_event_exceptions')[0].includes('or=(and(occurrence_date.gte.2026-10-31,occurrence_date.lte.2026-12-02),and(starts_at.gte.2026-10-31T03:30:00.000Z,starts_at.lte.2026-12-02T03:30:00.000Z))'), true)
})

Deno.test('raises the smart notifications at the person’s morning time: what it reads, saves, pushes and reports', async () => {
  NOW = Date.parse('2026-11-02T02:30:00Z') // 08:00 in Kolkata
  calls.length = 0
  const res = await realFetch(`http://localhost:${port}/`, { method: 'POST', headers: { Authorization: 'Bearer cron-secret-123' } })
  const stats = await res.json()
  assertEquals(stats, { checked: 1, fired: 0, skippedByPrefs: 0, duplicates: 0, quietHeld: 0, pushed: 1, pushErrors: 0, tokensRemoved: 0, failed: 0, calendarAlerts: 0, logNudges: 0, smart: 4, smartAt: '2026-11-02T02:30:00.000Z' })

  const saved = calls.filter((c) => c.method === 'POST' && c.url.includes('/rest/v1/notifications')).map((c) => c.body as Record<string, string>)
  assertEquals(saved.map((n) => [n.dedupe_key, n.kind, n.title, n.body]), [
    ['src:tasks-today:2026-11-02', 'task', 'Due today: Call bank', ''],
    ['src:interview:i1:60', 'job', 'Interview: Acme · Round 2', 'Starts today at 9:00 AM'],
    ['src:bills-today:2026-11-02', 'bill', 'Rent is due today', '₹15,000'],
    ['src:revision:2026-11-02', 'study', 'Revise Graphs', ''],
  ])
  const expo = calls.find((c) => c.url.includes('exp.host'))!
  assertEquals(expo.body, [{ to: 'ExpoPushToken[abc]', title: '4 new notifications', body: 'Due today: Call bank · Interview: Acme · Round 2 · Rent is due today · +1 more', sound: 'default', priority: 'high', channelId: 'reminders', data: { link: '/notifications', priority: 'high' } }])
  assertEquals((calls.find((c) => c.url.includes('/rpc/record_job_run'))!.body as { p_detail: string }).p_detail, JSON.stringify(stats)) // whole: the next run reads smartAt from it

  // Each read asks PostgREST for these people, the columns the rules need and no more rows than could matter.
  const read = (table: string) => calls.filter((c) => c.method === 'GET' && c.url.includes(`/rest/v1/${table}?`)).map((c) => new URL(c.url).searchParams)
  const [upcoming] = read('interview_events')
  assertEquals(upcoming.getAll('scheduled_at'), ['gt.2026-11-02T02:30:00.000Z', 'lte.2026-11-02T03:30:00.000Z'])
  assertEquals([upcoming.get('user_id'), upcoming.get('status'), upcoming.get('order')], ['in.(u1)', 'eq.scheduled', 'created_at.asc,id.asc'])
  const tasks = read('tasks').find((p) => !p.has('alert_minutes'))!
  assertEquals([tasks.get('select'), tasks.get('status'), tasks.get('due_date')], ['id,user_id,title,status,priority,due_date,start_time,created_at', 'in.(pending,in_progress)', 'lte.2026-11-02'])
  assertEquals(read('job_applications').map((p) => p.get('id') ?? p.getAll('followup_date').join()).sort(), ['gte.2026-11-02,lte.2026-11-02', 'in.(a1)'])
  const [topics] = read('learning_topics')
  assertEquals([topics.get('archived'), topics.get('revision_dates')], ['eq.false', 'ov.{2026-11-02}'])
  assertEquals(read('recurring_rules')[0].getAll('next_date'), ['gte.2026-11-02', 'lte.2026-11-05'])
  assertEquals(read('job_runs')[0].get('order'), 'started_at.desc')
  // Not read: no evening habits in the morning, no workout plan, no budget to hold the spending against, no health reminders.
  for (const table of ['habits', 'habit_logs', 'workouts', 'routines', 'transactions', 'health_logs', 'water_logs']) assertEquals([table, read(table).length], [table, 0])
})

Deno.test('a minute in which nothing falls due costs one more query, however many categories are on', async () => {
  NOW = Date.parse('2026-11-02T06:00:00Z') // 11:30 in Kolkata
  calls.length = 0
  const res = await realFetch(`http://localhost:${port}/`, { method: 'POST', headers: { Authorization: 'Bearer cron-secret-123' } })
  assertEquals((await res.json()).smart, 0)
  const gets = calls.filter((c) => c.method === 'GET').map((c) => new URL(c.url).pathname.replace('/rest/v1/', ''))
  assertEquals(gets.filter((t) => ['job_runs', 'user_security', 'recurring_rules', 'learning_topics', 'goals', 'budgets'].includes(t)), [])
  assertEquals(gets.filter((t) => t === 'interview_events').length, 1)
})
