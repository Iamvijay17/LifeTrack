// Who gets in, what they can reach, and what happens when something goes wrong.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SignJWT } from 'jose'
import { MCP_DEFAULT_TOOLS } from '@lifetrack/core/mcpCatalog'
import { addDays, todayStr } from '@lifetrack/utils'
import { SECRET, startHarness, type Harness } from './harness'

let h: Harness
beforeAll(async () => { h = await startHarness() })
afterAll(async () => { await h.close() })

const today = todayStr('Asia/Kolkata')
const rpcBody = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
const post = (token?: string, headers: Record<string, string> = {}) =>
  fetch(`${h.url}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify(rpcBody),
  })
const activity = (p: Awaited<ReturnType<Harness['person']>>) => p.rows('select name, operation, status, error_code, detail, client_name from mcp_activity order by id')

describe('authentication', () => {
  it('turns away a request without a token and says where to sign in', async () => {
    const res = await post()
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${h.url}/.well-known/oauth-protected-resource/mcp"`)
    const meta = await (await fetch(`${h.url}/.well-known/oauth-protected-resource/mcp`)).json()
    expect(meta).toMatchObject({ resource: `${h.url}/mcp`, authorization_servers: [h.url] })
  })

  it.each([
    ['nonsense', 'hello'],
    ['a well-formed token that was never issued', 'lt_mcp_pt_' + 'A'.repeat(43)],
    ['an authorization code', 'lt_mcp_code_' + 'A'.repeat(43)],
    ['a refresh token', 'lt_mcp_rt_' + 'A'.repeat(43)],
  ])('rejects %s', async (_label, token) => {
    const res = await post(token)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  it('does not accept a Supabase token, however genuine (no token passthrough)', async () => {
    const me = await h.person()
    const jwt = await new SignJWT({ sub: me.id, role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').sign(new TextEncoder().encode(SECRET))
    expect((await post(jwt)).status).toBe(401)
  })

  it('rejects an expired token', async () => {
    const me = await h.person()
    const { token, id } = await me.token()
    await h.db.db.exec(`update public.mcp_tokens set expires_at = now() - interval '1 minute' where connection_id = '${id}'`)
    const res = await post(token)
    expect(res.status).toBe(401)
    expect((await res.json()).error_description).toMatch(/expired/)
  })

  it('takes effect at once when access is revoked, regenerated or turned off', async () => {
    const me = await h.person()
    const a = await me.token(undefined, 'A')
    const b = await me.token(undefined, 'B')
    const client = await h.connect(a.token)
    expect((await h.call(client, 'get_goals')).error).toBe(false)

    await me.rpc('select public.mcp_revoke_connection($1) as r', [a.id])
    await expect(client.callTool({ name: 'get_goals', arguments: {} })).rejects.toThrow()
    expect((await post(a.token)).status).toBe(401)

    const fresh = await me.rpc<{ token: string }>('select public.mcp_rotate_token($1) as r', [b.id])
    expect((await post(b.token)).status).toBe(401)
    expect((await post(fresh.token)).status).not.toBe(401)

    await me.rpc('select public.mcp_set_enabled(false) as r')
    expect((await post(fresh.token)).status).toBe(401)
    await me.rpc('select public.mcp_set_enabled(true) as r')
    expect((await post(fresh.token)).status).not.toBe(401)
    expect(await me.rpc('select public.mcp_revoke_all() as r')).toBe(1)
    expect((await post(fresh.token)).status).toBe(401)
  })

  it('keeps the lifetime the person chose however often the token is regenerated', async () => {
    const me = await h.person()
    const { id } = await me.rpc<{ id: string }>('select public.mcp_create_token($1, $2, 7) as r', ['Weekly', ['get_goals']])
    // Moves the connection and its token into the past, as if that many days had gone by.
    const wait = (days: number) =>
      h.db.db.exec(`
        update public.mcp_connections set created_at = created_at - interval '${days} days', expires_at = expires_at - interval '${days} days' where id = '${id}';
        update public.mcp_tokens set expires_at = expires_at - interval '${days} days' where connection_id = '${id}';`)
    const daysLeft = async () => {
      await me.rpc('select public.mcp_rotate_token($1) as r', [id])
      const [row] = await me.rows('select extract(epoch from expires_at - now()) / 86400 as days from mcp_connections where id = $1', [id])
      return Math.round(Number(row.days))
    }
    await wait(6)
    expect(await daysLeft()).toBe(7)
    await wait(6)
    expect(await daysLeft()).toBe(7)
    await wait(30) // long expired
    expect(await daysLeft()).toBe(7)
  })

  it('refuses browser pages from other sites', async () => {
    const me = await h.person()
    const { token } = await me.token()
    expect((await post(token, { Origin: 'https://evil.example' })).status).toBe(403)
    const allowed = await post(token, { Origin: 'https://chatgpt.com' })
    expect(allowed.status).not.toBe(403)
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://chatgpt.com')
  })

  it('refuses a Host that is not this server', async () => {
    const res = await h.app.fetch(new Request('http://rebound.example/mcp', { method: 'POST', headers: { Host: 'rebound.example' }, body: '{}' }))
    expect(res.status).toBe(403)
  })
})

describe('permissions', () => {
  it('gives read access only unless write tools were chosen', async () => {
    const me = await h.person()
    const client = await h.connect((await me.token(MCP_DEFAULT_TOOLS)).token)
    expect((await h.call(client, 'get_goals')).error).toBe(false)
    for (const [name, args] of [
      ['create_task', { title: 'sneaky' }], ['create_goal', { title: 'sneaky' }], ['add_study_session', { minutes: 5 }],
      ['add_expense', { amount: 5, category: 'Food' }], ['add_sleep_log', { bedtime: '23:00', wake_time: '07:00' }],
    ] as const) {
      const out = await h.call(client, name, args)
      expect(out.error, name).toBe(true)
      expect(out.text).toMatch(/not allowed/)
    }
    expect(await me.rows('select 1 from tasks')).toEqual([])
    expect((await activity(me)).filter((a) => a.status === 'denied')).toHaveLength(5)
  })

  it('limits a connection to exactly its tools, including resources, and applies changes at once', async () => {
    const me = await h.person()
    const { token, id } = await me.token(['get_goals', 'create_task'])
    const client = await h.connect(token)
    expect((await h.call(client, 'create_task', { title: 'allowed' })).error).toBe(false)
    expect((await h.call(client, 'get_pending_tasks')).error).toBe(true)
    await expect(client.readResource({ uri: 'lifetrack://finance/monthly' })).rejects.toThrow(/not allowed/)

    await me.rpc('select public.mcp_set_tools($1, $2) as r', [id, ['get_pending_tasks']])
    expect((await h.call(client, 'create_task', { title: 'no longer' })).error).toBe(true)
    expect((await h.call(client, 'get_pending_tasks')).error).toBe(false)
  })

  it('leaves modules a connection cannot read out of overviews', async () => {
    const me = await h.person()
    await me.insert('transactions', { type: 'expense', amount_paise: 99900, category: 'Food', txn_date: today })
    const goal = await me.insert('goals', { title: 'Hours', category: 'Learning', target_minutes: 120 })
    await me.insert('study_sessions', { session_date: today, status: 'completed', duration_seconds: 3600, goal_id: goal.id })
    const client = await h.connect((await me.token(['get_dashboard_summary', 'get_weekly_overview', 'get_weekly_comparison', 'get_goals'])).token)
    for (const name of ['get_dashboard_summary', 'get_weekly_overview', 'get_weekly_comparison']) {
      const out = await h.call(client, name)
      expect(out.error, out.text).toBe(false)
      expect(out.text.replaceAll(goal.id, ''), name).not.toMatch(/999|study_minutes|"study"|Study time/) // a random id can hold 999 too
      expect(out.data.not_included).toContain('finance')
    }
    // Goal progress is still right, although study time itself is not shared.
    expect((await h.call(client, 'get_dashboard_summary')).data.goals[0].percent).toBe(50)
  })

  it('names the planned workout of the day only where Sleep & Health may be read (the plan is a setting, not a record)', async () => {
    const me = await h.person()
    await me.insert('habits', { name: 'Read a book', start_date: today })
    const plan = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, crypto.randomUUID()]))
    await me.rows('update public.user_settings set workout_plan = $1 returning user_id', [plan])
    const lines = async (...tools: string[]) => {
      const client = await h.connect((await me.token(tools)).token)
      return Promise.all(tools.slice(0, 2).map(async (name) => (await h.call(client, name)).data.anytime.map((i: any) => i.title)))
    }
    expect(await lines('get_daily_routine', 'get_today_overview')).toEqual([['Read a book'], ['Read a book']])
    const both = ['Read a book', 'Workout']
    expect(await lines('get_daily_routine', 'get_today_overview', 'get_sleep_summary')).toEqual([both, both])
  })
})

describe('one person can never reach another', () => {
  it('sees and changes only their own records, even with the other’s ids', async () => {
    const alice = await h.person()
    const bob = await h.person()
    const goal = await alice.insert('goals', { title: 'Alice secret goal' })
    const task = await alice.insert('tasks', { title: 'Alice secret task', due_date: today })
    const txn = await alice.insert('transactions', { type: 'expense', amount_paise: 4200, category: 'Food', txn_date: today, note: 'Alice secret' })
    await alice.insert('habits', { name: 'Alice secret habit' })
    const client = await h.connect((await bob.token()).token)

    for (const name of ['get_goals', 'get_pending_tasks', 'get_transactions', 'get_habits', 'get_dashboard_summary', 'get_today_overview']) {
      const out = await h.call(client, name)
      expect(out.text, name).not.toContain('Alice')
    }
    for (const [name, args] of [
      ['complete_task', { task_id: task.id }], ['update_goal_progress', { goal_id: goal.id, progress: 99 }],
      ['update_transaction', { transaction_id: txn.id, amount: 1 }], ['log_habit_completion', { habit: 'Alice secret habit' }],
    ] as const) {
      const out = await h.call(client, name, args)
      expect(out.error, name).toBe(true)
      expect(out.text, name).not.toContain('4,2')
    }
    expect((await alice.rows('select status from tasks'))[0].status).toBe('pending')
    expect((await alice.rows('select amount_paise::int as a from transactions'))[0].a).toBe(4200)
    expect(await alice.rows('select 1 from mcp_activity')).toEqual([])
    expect((await bob.rows('select 1 from mcp_activity')).length).toBeGreaterThan(0)
    expect(await alice.rows('select 1 from mcp_connections')).toEqual([])
  })

  it('cannot manage another person’s connections', async () => {
    const alice = await h.person()
    const bob = await h.person()
    const { id, token } = await alice.token()
    await expect(bob.rpc('select public.mcp_revoke_connection($1) as r', [id])).rejects.toThrow()
    await expect(bob.rpc('select public.mcp_set_tools($1, $2) as r', [id, ['get_goals']])).rejects.toThrow()
    await expect(bob.rpc('select public.mcp_rotate_token($1) as r', [id])).rejects.toThrow()
    expect((await post(token)).status).not.toBe(401)
  })
})

describe('database boundaries', () => {
  it('keeps token tables and server functions away from signed-in users and the public', async () => {
    const me = await h.person()
    for (const table of ['mcp_tokens', 'mcp_clients', 'mcp_auth_requests']) await expect(me.rows(`select * from ${table}`)).rejects.toThrow(/permission denied/)
    for (const sql of [
      "select public.mcp_srv_authenticate(repeat('a', 64), 1)",
      "select public.mcp_srv_register_client('x', array['https://x.example'])",
      "select public.mcp_srv_heartbeat('https://x.example', '1')",
      `select public._mcp_revoke('${me.id}')`,
    ]) {
      await expect(me.rows(sql), sql).rejects.toThrow(/permission denied/)
      await expect(h.db.asAnon((q) => q(sql)), sql).rejects.toThrow(/permission denied/)
    }
    await expect(me.rows(`insert into mcp_connections (user_id, kind, name, tools) values ('${me.id}', 'token', 'forged', '{}')`)).rejects.toThrow(/permission denied/)
    await expect(me.rows('update mcp_settings set enabled = true')).rejects.toThrow(/permission denied/)
  })

  it('gives the server role no table access at all', async () => {
    for (const table of ['tasks', 'transactions', 'profiles', 'mcp_tokens', 'mcp_connections', 'api_keys']) {
      await expect(h.db.db.transaction(async (tx) => { await tx.exec('set local role mcp_server'); await tx.query(`select * from public.${table}`) }), table).rejects.toThrow(/permission denied/)
    }
  })

  it('never uses a service-role key and stores no token in clear', async () => {
    const me = await h.person()
    const { token } = await me.token()
    const client = await h.connect(token)
    await h.call(client, 'get_goals')
    expect(new Set(h.emulator.requests.map((r) => r.role))).toEqual(new Set(['authenticated', 'mcp_server']))
    const stored = await h.db.db.query<{ n: number }>('select count(*)::int as n from public.mcp_tokens where hash = $1', [token])
    expect(stored.rows[0].n).toBe(0)
  })

  it('writes no token or secret to the server log', async () => {
    const me = await h.person()
    const { token } = await me.token()
    const client = await h.connect(token)
    h.emulator.faults.down = true
    await h.call(client, 'get_goals').catch(() => {})
    await post(token)
    h.emulator.faults.down = false
    const log = h.logs.join('\n')
    expect(log.length).toBeGreaterThan(0)
    expect(log).not.toContain(token)
    expect(log).not.toContain(SECRET)
    expect(log).not.toMatch(/lt_mcp_(at|rt|pt)_[A-Za-z0-9_-]{20}/)
    expect(log).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./)
  })
})

describe('app lock', () => {
  it('keeps locked modules closed to AI clients and says so instead of answering "nothing"', async () => {
    const me = await h.person()
    await me.insert('transactions', { type: 'expense', amount_paise: 100, category: 'Food', txn_date: today })
    await me.insert('health_logs', { log_date: addDays(today, -1), sleep_minutes: 400 })
    const { token } = await me.token()
    // A whole-app PIN lock: finance and notes are closed server-side to any session that has not unlocked.
    const session = await h.db.newSession(me.id)
    await h.db.asUser(me.id, (q) => q(`select public.set_pin('824913', 300)`), session)
    const client = await h.connect(token)
    for (const name of ['get_finance_summary', 'get_transactions']) {
      const out = await h.call(client, name)
      expect(out.error, name).toBe(true)
      expect(out.text).toMatch(/locked/)
    }
    expect((await h.call(client, 'add_expense', { amount: 1, category: 'Food' })).error).toBe(true)
    const summary = await h.call(client, 'get_dashboard_summary')
    expect(summary.data.locked_modules).toContain('Finance')
    expect((await h.call(client, 'get_sleep_summary')).data.average_sleep_minutes).toBe(400)
  })
})

describe('limits and failures', () => {
  it('rate-limits a connection', async () => {
    const limited = await startHarness({ MCP_RATE_LIMIT_PER_MIN: '5' })
    try {
      const me = await limited.person()
      const { token } = await me.token()
      const statuses = []
      // The count starts again with each minute of the clock, and one can begin in the middle: 12 are too many wherever that falls.
      for (let i = 0; i < 12; i++) {
        const res = await fetch(`${limited.url}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(rpcBody) })
        statuses.push(res.status)
        if (res.status === 429) expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
      }
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(2)
    } finally {
      await limited.close()
    }
  })

  it('slows down an address that keeps sending bad tokens', async () => {
    const own = await startHarness()
    try {
      let last = 0
      for (let i = 0; i < 35; i++) last = (await fetch(`${own.url}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer nope' }, body: '{}' })).status
      expect(last).toBe(429)
      // Someone else behind the same address is not locked out by that.
      const me = await own.person()
      const res = await fetch(`${own.url}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${(await me.token()).token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(rpcBody) })
      expect(res.status).not.toBe(429)
    } finally {
      await own.close()
    }
  })

  it('hides database details when the database fails', async () => {
    const me = await h.person()
    const client = await h.connect((await me.token()).token)
    await h.db.db.exec('alter table public.goals rename to goals_gone')
    try {
      const out = await h.call(client, 'get_goals')
      expect(out.error).toBe(true)
      expect(out.text).not.toMatch(/goals_gone|relation|select|public\./i)
    } finally {
      await h.db.db.exec('alter table public.goals_gone rename to goals')
    }
  })

  it('answers safely when the database cannot be reached', async () => {
    const me = await h.person()
    const { token } = await me.token()
    h.emulator.faults.down = true
    try {
      const res = await post(token)
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body).toMatchObject({ error: 'server_error' })
      expect(JSON.stringify(body)).not.toMatch(/fetch|stack|localhost/)
    } finally {
      h.emulator.faults.down = false
    }
  })

  it('records what was called without its arguments', async () => {
    const me = await h.person()
    const client = await h.connect((await me.token(undefined, 'My inspector')).token)
    await h.call(client, 'create_task', { title: 'Very private title' })
    await h.call(client, 'add_study_session', { minutes: 5, subject: 'Very private subject' })
    await h.call(client, 'add_expense', { amount: 5, category: 'Food' })
    const rows = await activity(me)
    expect(rows.map((r) => [r.name, r.operation, r.status])).toEqual([
      ['create_task', 'write', 'ok'], ['add_study_session', 'write', 'error'], ['add_expense', 'write', 'preview'],
    ])
    expect(rows[0].client_name).toBe('My inspector')
    expect(JSON.stringify(rows)).not.toContain('private')
  })
})
