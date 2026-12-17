// The browser's side of MCP access (migration 0040): the switch, connections and their permissions, activity, and the consent step of an OAuth
// sign-in. Reads go through row-level security and changes through the database's own functions, which decide who may do what.
import { supabase } from '@/lib/supabase'
import { AppError, toAppError } from './errors'
import { isDemo } from './demo'
import { PlatformUnavailable, platformAvailable } from './platform'

export { platformAvailable }

const MIGRATION =
  'Your database does not have the MCP tables yet. In Supabase → SQL Editor, run supabase/migrations/0040_mcp_server.sql once, then reload.'
// PGRST202: the function is missing; PGRST205 / 42P01: the table is. An AppError, because useLoad and useAction pass errors through toAppError, which
// would otherwise swap this message for its own guess at which migration is missing.
const fail = (error) => {
  if (['PGRST202', 'PGRST205', '42P01'].includes(error.code)) throw new AppError(MIGRATION, { code: error.code, cause: error })
  throw toAppError(error)
}
const sb = () => {
  if (isDemo()) throw new PlatformUnavailable('demo')
  if (!supabase) throw new PlatformUnavailable('local')
  return supabase
}
const must = ({ data, error }) => (error ? fail(error) : data)
const rpc = async (name, args) => must(await sb().rpc(name, args))

/** The server checks in every minute; three missed check-ins and it is shown as not running. */
export const HEARTBEAT_STALE_MS = 3 * 60_000
export function serverState(status, now = Date.now()) {
  if (!status) return 'never'
  return now - Date.parse(status.last_seen_at) <= HEARTBEAT_STALE_MS ? 'online' : 'offline'
}
export const endpointOf = (status) => (status?.public_url ? `${status.public_url.replace(/\/+$/, '')}/mcp` : null)

export function connectionState(c, now = Date.now()) {
  if (c.revoked_at) return 'revoked'
  if (c.expires_at && Date.parse(c.expires_at) <= now) return 'expired'
  if (c.kind === 'oauth' && !c.authorized_at) return 'pending'
  return 'active'
}

const CONNECTION_COLS = 'id,kind,name,redirect_host,tools,created_at,expires_at,revoked_at,authorized_at,last_used_at,request_count'

/** Everything the MCP page needs at a glance. */
export async function getMcpOverview() {
  const db = sb()
  const [settings, status, connections, used, activity] = await Promise.all([
    db.from('mcp_settings').select('enabled').maybeSingle(),
    db.from('mcp_server_status').select('public_url,version,transport,last_seen_at').maybeSingle(),
    db.from('mcp_connections').select(CONNECTION_COLS).is('revoked_at', null).order('created_at', { ascending: false }),
    // Includes revoked connections: "last successful connection" is history, not current access.
    db
      .from('mcp_connections')
      .select('name,last_used_at')
      .not('last_used_at', 'is', null)
      .order('last_used_at', { ascending: false })
      .limit(1),
    db.from('mcp_activity').select('name,status,client_name,created_at').order('created_at', { ascending: false }).limit(1),
  ])
  return {
    enabled: Boolean(must(settings)?.enabled),
    status: must(status),
    connections: must(connections),
    lastConnection: must(used)[0] ?? null,
    lastActivity: must(activity)[0] ?? null,
  }
}

export const ACTIVITY_PAGE = 25
export async function listMcpActivity({ page = 0, status = '' } = {}) {
  let q = sb()
    .from('mcp_activity')
    .select('id,client_name,name,kind,operation,status,error_code,detail,duration_ms,created_at', { count: 'exact' })
  if (status) q = q.eq('status', status)
  const { data, error, count } = await q
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(page * ACTIVITY_PAGE, page * ACTIVITY_PAGE + ACTIVITY_PAGE - 1)
  if (error) fail(error)
  return { rows: data, total: count ?? data.length }
}

export const setMcpEnabled = (enabled) => rpc('mcp_set_enabled', { p_enabled: enabled })
export const setConnectionTools = (id, tools) => rpc('mcp_set_tools', { p_connection: id, p_tools: tools })
export const revokeConnection = (id) => rpc('mcp_revoke_connection', { p_connection: id })
export const revokeAllConnections = () => rpc('mcp_revoke_all')
export const createMcpToken = ({ name, tools, days }) => rpc('mcp_create_token', { p_name: name, p_tools: tools, p_expires_days: days })
export const rotateMcpToken = (id) => rpc('mcp_rotate_token', { p_connection: id })
export const clearMcpActivity = () => rpc('mcp_clear_activity')

// ------------------------------------------------------------------------------------------------------------------ OAuth consent
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']
/** The address to send the browser back to. The server only registers https and loopback addresses; anything else is refused here too. */
export function returnUrl(redirectUri, params) {
  const url = new URL(redirectUri)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.includes(url.hostname)))
    throw new Error('That app asked to be sent to an address that is not allowed.')
  for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, value)
  return url.toString()
}

/** The pending request, or null when it has expired or was already answered. */
export const getAuthRequest = (id) =>
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? '') ? rpc('mcp_auth_request', { p_id: id }) : Promise.resolve(null)

export async function approveAuthRequest(id, tools) {
  const grant = await rpc('mcp_approve', { p_id: id, p_tools: tools })
  return returnUrl(grant.redirect_uri, { code: grant.code, state: grant.state, iss: grant.iss })
}

export async function denyAuthRequest(id) {
  const out = await rpc('mcp_deny', { p_id: id })
  return out ? returnUrl(out.redirect_uri, { error: 'access_denied', state: out.state, iss: out.iss }) : null
}
