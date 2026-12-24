import { createClient } from '@supabase/supabase-js'
import { getUserId } from './session'

/**
 * The library sends a request with the PUBLIC key when it has no valid sign-in at hand. After more than an hour without a connection that is so for the first
 * minute (it waits before it renews the sign-in again): the database refuses nobody's request with "permission denied", and a waiting change was marked as
 * refused for good. While somebody is signed in such a request is not sent; it counts as no connection yet, so everything tries again by itself.
 */
const neverAsNobody = (anonKey, send) => async (input, init) => {
  const url = typeof input === 'string' ? input : (input?.url ?? String(input))
  if (getUserId() && url.includes('/rest/v1/')) {
    const as = new Headers(init?.headers ?? input?.headers).get('Authorization')
    if (!as || as === `Bearer ${anonKey}`) throw new TypeError('fetch failed: the sign-in has not been renewed yet')
  }
  return send(input, init)
}

/**
 * Build a Supabase client from the PUBLIC url + anon/publishable key only (never a service-role key).
 * `auth` lets each platform choose session storage (web: localStorage default; mobile: Expo SecureStore adapter).
 * `global` (optional) is supabase-js's own `global` option: the apps use it to label each database request with its source and a request id (audit log).
 */
export function createSupabaseClient({ url, anonKey, auth = {}, global }) {
  const send = neverAsNobody(anonKey, global?.fetch ?? ((...args) => fetch(...args)))
  return createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, ...auth }, global: { ...global, fetch: send } })
}

/** True only when real project credentials are present. */
export const hasCredentials = (url, key) => Boolean(url && key && !url.includes('YOUR-PROJECT') && !key.includes('YOUR-'))
