// Pure helpers for deep links and notification taps. Kept free of React/Expo so they are unit-tested.

/** Web-style link paths (what the server stores in notifications.link) → mobile routes. Unknown links fall back to the dashboard. */
const TABS = new Set(['/planner', '/habits', '/finance'])
const MODULES = new Set(['calendar', 'learning', 'jobs', 'fitness', 'health', 'nutrition', 'focus', 'notes', 'goals', 'analytics', 'settings', 'notifications', 'search', 'routines', 'time', 'then-now', 'security'])
/** The screens that open on the section a link names. */
const OPENS_ON_TAB = new Set(['health', 'notifications'])
// Web pages that have no mobile screen yet map to the closest useful place, and the automations to their screen here, which has another name.
const FALLBACK: Record<string, string> = {
  '/reports': '/module/analytics', '/export': '/module/settings', '/automation': '/module/routines', '/automation/history': '/module/routines?tab=history',
}

/** Pages whose web link can name one record: the query parameter it is in, and the kind of record it is (the kinds of @lifetrack/core/globalSearch). */
const NAMED: Record<string, [param: string, kind: string]> = { notes: ['note', 'note'], jobs: ['app', 'application'] }

// Every row's id is a UUID; anything else in a link is not a record.
const isRecordId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

/** A screen with a record to open on it: `?open=note:<id>`, which the screen reads with useOpenRecord. Without a usable id it is just the screen. */
export function withRecord(route: string, kind: string, id: unknown): string {
  return isRecordId(id) ? `${route}${route.includes('?') ? '&' : '?'}open=${kind}:${id}` : route
}
/** The record an `open` parameter names, or null when it does not name one. */
export function recordFromParam(open: unknown): { kind: string; id: string } | null {
  const [, kind, id] = (typeof open === 'string' && /^([a-z]+):(.+)$/.exec(open)) || []
  return kind && isRecordId(id) ? { kind, id } : null
}

/** The mobile route of a web link, with the record it names, if it names one. */
export function webLinkToRoute(link: string | null | undefined): string {
  const screen = webLinkToScreen(link)
  const [param, kind] = NAMED[screen.replace('/module/', '')] ?? []
  const id = param ? new RegExp(`^[^?#]*\\?(?:[^#]*&)?${param}=([^&#]+)`).exec(link!)?.[1] : undefined
  return kind ? withRecord(screen, kind, id) : screen
}

/** The same without the record: only the screen, and the day, section or view the link names. */
export function webLinkToScreen(link: string | null | undefined): string {
  if (!link) return '/'
  let path = link.trim()
  try { if (/^[a-z]+:\/\//i.test(path)) path = new URL(path).pathname } catch { return '/' }
  const tab = /\?(?:[^#]*&)?tab=([a-z]+)/.exec(link)?.[1]
  const date = /\?(?:[^#]*&)?date=(\d{4}-\d{2}-\d{2})(?=[&#]|$)/.exec(link)?.[1]
  path = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  if (path === '/') return '/'
  if (path === '/finance' && /\?(?:[^#]*&)?view=bills(?:[&#]|$)/.test(link)) return '/finance?view=bills'
  if (TABS.has(path)) return path
  if (FALLBACK[path]) return FALLBACK[path]
  const m = /^\/(?:module\/)?([a-z-]+)$/.exec(path)
  if (!m || !MODULES.has(m[1])) return '/'
  // A calendar alert names the day it is about.
  if (m[1] === 'calendar' && date) return `/module/calendar?date=${date}`
  return OPENS_ON_TAB.has(m[1]) && tab ? `/module/${m[1]}?tab=${tab}` : `/module/${m[1]}`
}

/** Extracts the router path from an incoming URL (custom scheme or https). `lifetrack://planner` → `/planner`. */
export function pathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const m = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(url)
  if (!m) return url.startsWith('/') ? (url.split('?')[0] || '/') : null
  const scheme = m[1].toLowerCase()
  let rest = m[2]
  if (scheme === 'exp' || scheme.startsWith('exp+')) rest = rest.replace(/^[^/]*\/(--\/)?/, '') // dev-client / Expo Go wrapper
  else if (scheme === 'http' || scheme === 'https') rest = rest.replace(/^[^/]*\/?/, '')
  const path = '/' + rest.split('?')[0].split('#')[0].replace(/^\/+/, '').replace(/\/+$/, '')
  return path === '/' ? '/' : path
}

const PUBLIC = ['/sign-in', '/sign-up', '/forgot-password', '/auth-callback', '/reset-password']
/** Paths that work signed-out; anything else needs a session and is remembered until sign-in completes. */
export const isPublicPath = (p: string) => PUBLIC.some((x) => p === x || p.startsWith(x + '/'))
export const needsSession = (p: string | null) => !!p && p !== '/' && !isPublicPath(p)

let pending: string | null = null
/** Remember where a signed-out user was heading so we can take them there after sign-in. */
export const rememberPending = (path: string | null) => { if (needsSession(path)) pending = path }
export const takePending = () => { const p = pending; pending = null; return p }
export const peekPending = () => pending
