// The real migrations (supabase/migrations) in an in-memory Postgres, reached through the real supabase-js client and the app's own adapter: what
// services/db.js talks to in production, without a network. The in-memory stand-in of the other tests knows no check constraints, no triggers and no
// row-level security, so it cannot prove that a restored row is accepted.
//
// The part between client and database does what matters for a backup the way PostgREST does it on a hosted project: one transaction per request, the
// `authenticated` role with the person's id and session, at most 1000 rows per answer, `on_conflict`, `columns`, exact counts, and the same error codes.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { createClient } from '@supabase/supabase-js'
import { createSupabaseAdapter, createSupabaseSecurity } from '@lifetrack/data'
import { AUTH_STUB } from '../../../supabase/tests/authStub'

const MIGRATIONS = path.resolve(import.meta.dirname, '../../../supabase/migrations')
/** The most rows a hosted project puts into one answer, whatever was asked for. */
export const MAX_ROWS = 1000

const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw Object.assign(new Error(`bad identifier ${name}`), { code: '42601' })
  return `"${name}"`
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])
const OPERATORS = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' }

function where(params, values) {
  const parts = []
  for (const [column, expression] of params) {
    if (RESERVED.has(column)) continue
    const at = expression.indexOf('.')
    const op = expression.slice(0, at)
    const value = expression.slice(at + 1)
    if (OPERATORS[op]) parts.push(`t.${ident(column)} ${OPERATORS[op]} $${values.push(value)}`)
    else if (op === 'in') {
      const items = value.slice(1, -1).split(',').filter(Boolean)
      parts.push(
        items.length ? `t.${ident(column)} in (${items.map((v) => `$${values.push(v.replace(/^"|"$/g, ''))}`).join(',')})` : 'false',
      )
    } else throw new Error(`the stand-in has no filter ${expression}`)
  }
  return parts.length ? ` where ${parts.join(' and ')}` : ''
}

const STATUS = { 23503: 409, 23505: 409, 42501: 403, '42P01': 404, PGRST205: 404, 57014: 500 }
const refusal = (code, message) => Object.assign(new Error(message), { code })

/** @param {{ until?: string }} [options] `until`: only the migrations before that file name (a database that was never updated). */
export async function createDatabase({ until = '~' } = {}) {
  const pg = new PGlite({ extensions: { pgcrypto } })
  await pg.exec(AUTH_STUB)
  for (const f of readdirSync(MIGRATIONS)
    .filter((x) => x.endsWith('.sql') && x < until)
    .sort())
    await pg.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'))
  const sql = async (text, params) => (await pg.query(text, params)).rows

  const columns = {}
  for (const c of await sql(`select table_name, column_name from information_schema.columns where table_schema = 'public'`))
    (columns[c.table_name] ??= new Set()).add(c.column_name)

  /** Every request, in order: what was asked of which table, with how many rows, and how long the database took. */
  const requests = []
  /** Set by a test to stand between the app and the database: `(request, run) => run()`. Throw `lostConnection()` before or after `run()`. */
  const wire = { intercept: null }

  const answer = async (tx, { method, name, params, body, prefer }) => {
    const one = async (text, values) => (await tx.query(text, values)).rows[0]
    if (name.startsWith('rpc/')) {
      const fn = name.slice(4)
      await tx.exec('reset role')
      const meta = await one(
        `select p.proargnames as names, format_type(p.prorettype, null) as returns,
                array(select format_type(x, null) from unnest(p.proargtypes) with ordinality u(x, o) order by o) as types
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`,
        [fn],
      )
      await tx.exec('set local role authenticated')
      if (!meta) throw refusal('PGRST202', `Could not find the function public.${fn} in the schema cache`)
      const given = Object.entries(body ?? {})
      const args = given.map(([k], i) => `${ident(k)} => $${i + 1}::${meta.types[(meta.names ?? []).indexOf(k)]}`)
      const row = await one(
        `select to_json(public.${ident(fn)}(${args.join(', ')})) as j`,
        given.map(([, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)),
      )
      return { status: 200, text: JSON.stringify(row.j) }
    }
    if (!columns[name]) throw refusal('PGRST205', `Could not find the table 'public.${name}' in the schema cache`)
    const table = `public.${ident(name)}`
    const values = []
    const rows = async (from) =>
      // `one_row`: a table can have a column called x (life_map_positions), and json_agg(x) would then be that column
      one(`with one_row as (${from}) select coalesce(json_agg(one_row), '[]')::text as j, count(*)::int as n from one_row`, values)

    if (method === 'GET' || method === 'HEAD') {
      const chosen = (params.get('select') ?? '*').split(',').map((c) => (c === '*' ? 't.*' : `t.${ident(c)}`))
      const order = (params.get('order') ?? '')
        .split(',')
        .filter(Boolean)
        .map((o) => `t.${ident(o.split('.')[0])} ${o.includes('.desc') ? 'desc' : 'asc'}`)
      const filter = where(params, values)
      const total = prefer.includes('count=exact') ? (await one(`select count(*)::int as n from ${table} t${filter}`, values)).n : null
      const offset = Number(params.get('offset') ?? 0)
      const limit = Math.min(Number(params.get('limit') ?? MAX_ROWS), MAX_ROWS)
      const got = await rows(
        `select ${chosen.join(', ')} from ${table} t${filter}${order.length ? ` order by ${order.join(', ')}` : ''} limit ${limit} offset ${offset}`,
      )
      const range = `${got.n ? `${offset}-${offset + got.n - 1}` : '*'}/${total ?? '*'}`
      return { status: 200, text: method === 'HEAD' ? null : got.j, headers: { 'Content-Range': range }, rows: got.n }
    }
    if (method === 'POST') {
      const list = Array.isArray(body) ? body : [body]
      const named =
        params
          .get('columns')
          ?.split(',')
          .map((c) => c.replace(/"/g, '')) ?? Object.keys(list[0])
      const unknown = named.find((c) => !columns[name].has(c))
      if (unknown) throw refusal('PGRST204', `Could not find the '${unknown}' column of '${name}' in the schema cache`)
      const cols = named.map(ident).join(', ')
      values.push(JSON.stringify(list))
      let conflict = ''
      if (prefer.includes('resolution=')) {
        const keys = (params.get('on_conflict') ?? 'id').split(',').map(ident).join(', ')
        conflict = ` on conflict (${keys}) do ${prefer.includes('ignore-duplicates') ? 'nothing' : `update set ${named.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`}`
      }
      const got = await rows(
        `insert into ${table} (${cols}) select ${cols} from json_populate_recordset(null::${table}, $1::json)${conflict} returning *`,
      )
      return { status: 201, text: got.j, rows: list.length }
    }
    if (method === 'PATCH') {
      values.push(JSON.stringify(body))
      const change = Object.keys(body)
        .map((c) => `${ident(c)} = r.${ident(c)}`)
        .join(', ')
      const got = await rows(
        `update ${table} t set ${change} from json_populate_record(null::${table}, $1::json) r${where(params, values)} returning t.*`,
      )
      return { status: 200, text: got.j, rows: got.n }
    }
    const got = await rows(`delete from ${table} t${where(params, values)} returning t.*`)
    return { status: 200, text: got.j, rows: got.n }
  }

  const reply = (status, text, headers = {}) =>
    new Response(text ?? null, { status, headers: { 'Content-Type': 'application/json', ...headers } })

  const fetch = async (input, init = {}) => {
    const url = new URL(String(input.url ?? input))
    const headers = new Headers(init.headers)
    const [user, session] = (headers.get('authorization') ?? '').replace('Bearer ', '').split('~')
    const request = {
      method: init.method ?? 'GET',
      name: url.pathname.replace('/rest/v1/', ''),
      params: url.searchParams,
      body: init.body ? JSON.parse(init.body) : undefined,
      prefer: headers.get('prefer') ?? '',
      user,
    }
    const run = async () => {
      const started = performance.now()
      try {
        const got = await pg.transaction(async (tx) => {
          const claims = JSON.stringify({ sub: user, role: 'authenticated', session_id: session })
          await tx.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [user, claims])
          await tx.exec('set local role authenticated')
          return answer(tx, request)
        })
        requests.push({ ...request, rows: got.rows ?? 0, ms: performance.now() - started })
        if (headers.get('accept')?.includes('vnd.pgrst.object')) {
          const [first, second] = JSON.parse(got.text)
          return first && !second
            ? reply(got.status, JSON.stringify(first))
            : reply(406, JSON.stringify({ code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' }))
        }
        return reply(got.status, got.text, got.headers)
      } catch (e) {
        requests.push({ ...request, rows: 0, error: e.code, ms: performance.now() - started })
        return reply(
          STATUS[e.code] ?? 400,
          JSON.stringify({ code: e.code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null }),
        )
      }
    }
    return wire.intercept ? wire.intercept(request, run) : run()
  }

  /** A new account (its profile and settings rows are made by the sign-up trigger) with a session of its own. */
  const signUp = async (email = `${crypto.randomUUID()}@example.com`) => {
    const [{ id }] = await sql('insert into auth.users (email) values ($1) returning id', [email])
    const [{ id: session }] = await sql('insert into auth.sessions (user_id) values ($1) returning id', [id])
    const client = createClient('http://database.test', 'anon', {
      global: { fetch },
      accessToken: async () => `${id}~${session}`,
    })
    return { id, session, client, db: createSupabaseAdapter(client), security: createSupabaseSecurity(client) }
  }
  /** Everything a person has, read past row-level security. */
  const rowsOf = async (person, tables) => {
    const out = {}
    for (const t of tables)
      out[t] = (
        await sql(`select coalesce(json_agg(one_row order by one_row.id), '[]') as j from public.${ident(t)} one_row where user_id = $1`, [
          person.id,
        ])
      )[0].j
    return out
  }
  return { sql, signUp, rowsOf, columns, requests, wire, close: () => pg.close() }
}

/** What `fetch` does when the connection is gone. */
export const lostConnection = () => new TypeError('Failed to fetch')
