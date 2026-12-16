// Supabase Edge Function (Deno). Runs every minute (see docs/ROUTINE_AUTOMATION.md): runs each person's routines that are due, with the app
// closed. It is the SAME executor the apps use (generated copies in ../_shared/auto, see scripts/sync-function-core.mjs), so a routine behaves
// the same wherever it runs, and a routine the app already ran is never run twice (claim-first runs under a unique key).
// Deploy with:  supabase functions deploy run-automations --no-verify-jwt     Required secret:  CRON_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions by Supabase itself and never leave the server.
import { createClient } from '@supabase/supabase-js'
import { createServerDb } from '../_shared/auto/serverDb.js'
import { runAll } from '../_shared/auto/serverAutomation.js'
import { respectModuleLocks } from './locks.js'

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
  // The service role passes every lock, so the runner asks for the person's lock settings itself (see locks.js).
  const loadSecurity = async (userId: string) => {
    const r = await sb.from('user_security').select('*').eq('user_id', userId).maybeSingle()
    if (r.error && !['42P01', 'PGRST205'].includes(r.error.code)) throw new Error(r.error.message) // a project without 0012 has no locks
    return r.data
  }
  try {
    const result = await runAll({ db: respectModuleLocks(createServerDb(sb), loadSecurity), log: (m: string) => console.log('[run-automations]', m) })
    // Counts only: no titles, notes or anything a person wrote ever reaches the logs.
    console.log('[run-automations]', JSON.stringify({ users: result.users, checked: result.checked, ran: result.ran, skipped: result.skipped, failed: result.failed.length }))
    return Response.json(result, { status: result.failed.length ? 207 : 200 })
  } catch (e) {
    console.error('[run-automations] failed:', (e as Error).message)
    return Response.json({ error: 'run failed' }, { status: 500 })
  }
})
