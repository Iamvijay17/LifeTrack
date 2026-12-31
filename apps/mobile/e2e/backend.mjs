// The account the checks use, and what the phone saved for it: read and written through the same public API as the app. Only a local Supabase, never the real project.
import { execFileSync } from 'node:child_process'

const url = process.env.SUPABASE_URL ?? ''
const key = process.env.SUPABASE_ANON_KEY ?? ''
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be those of a local Supabase (supabase start).')

async function call(path, { method = 'GET', body, token = key, prefer } = {}) {
  const r = await fetch(url + path, { method, headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) }, body: body && JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} answered ${r.status}: ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

/** A new account of its own for each run. */
export async function newAccount() {
  const email = `phone-${Date.now()}@example.com`
  const password = `Phone-check-${Math.random().toString(36).slice(2, 10)}`
  const { access_token: token, user } = await call('/auth/v1/signup', { method: 'POST', body: { email, password, data: { display_name: 'Phone check' } } })
  if (!token) throw new Error('The sign-up gave no session: is email confirmation on?')
  const rows = (table, query = '') => call(`/rest/v1/${table}?select=*${query && `&${query}`}`, { token })
  return {
    email, password, id: user.id, rows,
    settings: (change) => call(`/rest/v1/user_settings?user_id=eq.${user.id}`, { method: 'PATCH', body: change, token, prefer: 'return=minimal' }),
    /** Rows with the same columns; gives them back as they were stored. */
    add: (table, list) => call(`/rest/v1/${table}`, { method: 'POST', body: list.map((row) => ({ user_id: user.id, ...row })), token, prefer: 'return=representation' }),
  }
}

/** The error log (System Health). Nobody but an administrator of LifeTrack may read it, so this one looks into the local database itself. */
export function errorsTold() {
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).trim()
  const [database] = docker('ps', '-q', '--filter', 'name=supabase_db_').split('\n')
  return docker('exec', database, 'psql', '-U', 'postgres', '-At', '-c', "select concat_ws(' · ', message, route, release) from public.app_errors").split('\n').filter(Boolean)
}
