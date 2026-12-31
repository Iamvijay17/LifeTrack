// Tells the database's error log about errors nobody expected; System Health shows them (docs/SYSTEM_HEALTH.md). The website and the phone use the same.
// Only the message, the first lines of the stack and the route WITHOUT its query string or hash leave the device: no user id, no data, no address with a token.

/** Strips anything that looks like a secret from text before it is sent. */
export const scrub = (s) =>
  String(s ?? '')
    .replace(/(eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,})/g, '[token]') // JWTs
    .replace(/\b(lt_live_|whsec_)[\w-]{6,}/g, '[secret]')
    .replace(/([?&#](?:access_token|refresh_token|token|code|key|apikey|password)=)[^&\s)]+/gi, '$1[redacted]')

/**
 * What is told about an error; null when there is nothing to tell.
 * @param {string} category 'frontend', 'sync', 'network', 'auth' or 'api'; the log files anything else under 'other'
 * @param {unknown} error
 * @param {string} [route]
 */
export function describeError(category, error, route = '') {
  const { message: said, stack: trace } = /** @type {{ message?: unknown, stack?: unknown }} */ (Object(error))
  const message = scrub(said ?? error).slice(0, 300)
  if (!message) return null
  const stack = scrub(trace).split('\n').slice(0, 8).join('\n').slice(0, 2000)
  return { category, message, stack, route }
}

/** The same for two reports of one error: the log counts them as one too. @param {{ category: string, message: string, stack: string }} report */
export const errorKey = ({ category, message, stack }) => `${category}|${message}|${stack.split('\n')[1] ?? ''}`

/**
 * Sends one report. Resolves to false when it is worth sending again later (no connection), and never fails: telling about an error must not cause one.
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {{ category: string, message: string, stack: string, route: string }} report
 * @param {string} release
 */
export async function sendErrorReport(supabase, { category, message, stack, route }, release) {
  try {
    const { error } = await supabase.rpc('report_client_error', { p_category: category, p_message: message, p_stack: stack, p_route: route, p_release: release })
    return !error || error.code === 'PGRST202' // a database without the log
  } catch {
    return false
  }
}
