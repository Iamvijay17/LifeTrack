// A small stand-in for PostgREST over in-memory Postgres, covering the requests this server makes. It does what matters for these tests the way the
// real one does: verifies the bearer token, switches to the role it names and sets the request claims and headers inside one transaction, so
// row-level security, grants and the app lock are the real ones from supabase/migrations.
import { jwtVerify } from 'jose'
import type { PGlite } from '@electric-sql/pglite'

const ROLES = new Set(['anon', 'authenticated', 'mcp_server'])
const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw Object.assign(new Error(`bad identifier ${name}`), { code: '42601' })
  return `"${name}"`
}
const OPERATORS: Record<string, string> = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=', neq: '<>' }
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'])

function where(params: URLSearchParams, values: unknown[]) {
  const parts: string[] = []
  for (const [column, expression] of params) {
    if (RESERVED.has(column)) continue
    const at = expression.indexOf('.')
    const op = expression.slice(0, at)
    const value = expression.slice(at + 1)
    if (op in OPERATORS) parts.push(`t.${ident(column)} ${OPERATORS[op]} $${values.push(value)}`)
    else if (op === 'is' && value === 'null') parts.push(`t.${ident(column)} is null`)
    else if (op === 'not' && value === 'is.null') parts.push(`t.${ident(column)} is not null`)
    else if (op === 'in') {
      const items = value.slice(1, -1).split(',').filter(Boolean).map((v) => v.replace(/^"|"$/g, ''))
      parts.push(items.length ? `t.${ident(column)} in (${items.map((v) => `$${values.push(v)}`).join(',')})` : 'false')
    } else throw Object.assign(new Error(`unsupported filter ${expression}`), { code: '42601' })
  }
  return parts.length ? ` where ${parts.join(' and ')}` : ''
}

export interface EmulatorLog {
  method: string
  path: string
  role: string
}

export function postgrestEmulator(db: PGlite, secret: string) {
  const requests: EmulatorLog[] = []
  /** Set to make every call fail, as when the database is down. */
  const faults = { down: false }

  const run: typeof fetch = async (input, init) => {
    if (faults.down) throw new TypeError('fetch failed')
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    const reply = (status: number, body?: unknown) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

    let claims: Record<string, unknown>
    try {
      const token = (headers.get('authorization') ?? '').replace(/^Bearer /, '')
      claims = (await jwtVerify(token, new TextEncoder().encode(secret))).payload
    } catch {
      return reply(401, { code: 'PGRST301', message: 'JWT invalid' })
    }
    const role = String(claims.role)
    if (!ROLES.has(role)) return reply(401, { code: 'PGRST301', message: 'unknown role' })
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    requests.push({ method, path, role })

    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const prefer = headers.get('prefer') ?? ''
    const object = (headers.get('accept') ?? '').includes('vnd.pgrst.object')

    try {
      const result = await db.transaction(async (tx) => {
        const set = (name: string, value: string) => tx.query('select set_config($1, $2, true)', [name, value])
        await set('request.jwt.claim.sub', String(claims.sub ?? ''))
        await set('request.jwt.claims', JSON.stringify(claims))
        await set('request.headers', JSON.stringify(Object.fromEntries([...headers].filter(([k]) => k !== 'authorization' && k !== 'apikey'))))
        await tx.exec(`set local role ${role}`)
        const rows = async (sql: string, values: unknown[]) => (await tx.query<{ j: unknown }>(sql, values)).rows[0]?.j

        if (path.startsWith('rpc/')) {
          const name = path.slice(4)
          await tx.exec('reset role')
          const meta = (await tx.query<{ names: string[] | null; types: string; returns: string }>(
            `select p.proargnames as names, coalesce((select string_agg(format_type(x, null), '|' order by o) from unnest(p.proargtypes) with ordinality u(x, o)), '') as types,
                    format_type(p.prorettype, null) as returns
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name])).rows[0]
          await tx.exec(`set local role ${role}`)
          if (!meta) return { status: 404, body: { code: 'PGRST202', message: `no function ${name}` } }
          const types = meta.types ? meta.types.split('|') : []
          const args = Object.keys(body ?? {}).map((key) => {
            const type = types[(meta.names ?? []).indexOf(key)]
            const from = type.endsWith('[]')
              ? `case when ($1::json)->'${key}' is null or json_typeof(($1::json)->'${key}') = 'null' then null else array(select json_array_elements_text(($1::json)->'${key}'))::${type} end`
              : `(($1::json)->>'${key}')::${type}`
            return `${ident(key)} => ${from}`
          })
          const call = `public.${ident(name)}(${args.join(', ')})`
          const values = args.length ? [JSON.stringify(body)] : []
          if (meta.returns === 'void') {
            await tx.query(`select ${call}`, values)
            return { status: 204 }
          }
          return { status: 200, body: await rows(`select to_json(${call}) as j`, values) }
        }

        const table = `public.${ident(path)}`
        const params = url.searchParams
        const values: unknown[] = []

        if (method === 'GET') {
          const columns = params.get('select') ?? '*'
          const select = columns === '*' ? 't.*' : columns.split(',').map((c) => `t.${ident(c.trim())}`).join(', ')
          const order = (params.get('order') ?? '').split(',').filter(Boolean).map((o) => {
            const [column, direction] = o.split('.')
            return `t.${ident(column)} ${direction === 'desc' ? 'desc' : 'asc'}`
          })
          const filter = where(params, values)
          const limit = params.get('limit')
          const offset = params.get('offset')
          const sql = `select ${select} from ${table} t${filter}${order.length ? ` order by ${order.join(', ')}` : ''}${limit ? ` limit ${Number(limit)}` : ''}${offset ? ` offset ${Number(offset)}` : ''}`
          return { status: 200, body: await rows(`select coalesce(json_agg(x), '[]') as j from (${sql}) x`, values) }
        }
        if (method === 'POST') {
          const list = Array.isArray(body) ? body : [body]
          const columns = [...new Set(list.flatMap((r: object) => Object.keys(r)))]
          const cols = columns.map(ident).join(', ')
          values.push(JSON.stringify(list))
          let conflict = ''
          if (prefer.includes('resolution=')) {
            const keys = (params.get('on_conflict') ?? 'id').split(',')
            const updates = columns.filter((c) => !keys.includes(c)).map((c) => `${ident(c)} = excluded.${ident(c)}`)
            conflict = ` on conflict (${keys.map(ident).join(', ')}) do ${prefer.includes('ignore-duplicates') || !updates.length ? 'nothing' : `update set ${updates.join(', ')}`}`
          }
          const insert = `insert into ${table} (${cols}) select ${cols} from json_populate_recordset(null::${table}, $1::json)${conflict} returning *`
          return { status: 201, body: await rows(`with x as (${insert}) select coalesce(json_agg(x), '[]') as j from x`, values) }
        }
        if (method === 'PATCH') {
          const columns = Object.keys(body)
          values.push(JSON.stringify(body))
          const update = `update ${table} t set ${columns.map((c) => `${ident(c)} = r.${ident(c)}`).join(', ')} from json_populate_record(null::${table}, $1::json) r${where(params, values)} returning t.*`
          return { status: 200, body: await rows(`with x as (${update}) select coalesce(json_agg(x), '[]') as j from x`, values) }
        }
        if (method === 'DELETE') {
          const remove = `delete from ${table} t${where(params, values)} returning t.*`
          return { status: 200, body: await rows(`with x as (${remove}) select coalesce(json_agg(x), '[]') as j from x`, values) }
        }
        return { status: 405, body: { message: 'unsupported' } }
      })

      if (result.status === 204) return reply(204)
      if (object && Array.isArray(result.body)) {
        return result.body.length === 1 ? reply(result.status, result.body[0]) : reply(406, { code: 'PGRST116', message: 'expected one row' })
      }
      return reply(result.status, result.body)
    } catch (error) {
      const e = error as { code?: string; message: string }
      return reply(e.code === '42501' ? 403 : 400, { code: e.code, message: e.message })
    }
  }

  return { fetch: run, requests, faults }
}
