// Where banners come from, besides the missing-information rules (setupCompletion.js):
//   announcements   product news, offers and maintenance notices kept in the database (table `announcements`), filtered by audience
//   signals         things in the person's own data that deserve a nudge now: an important reminder, a deadline, a goal falling behind
// Pure, and shared by the web app and the phone. Every function returns banner candidates; `selectBanners` (banners.js) decides which are shown.
import { diffDays, fmtDay } from '@lifetrack/utils'
import { bucketOf, BUCKETS } from './flags'
import { compareVersions, DAY_MS } from './banners'
import { goalPercent, isOverdue } from './goals'
import { isUnread, normalizePriority, safeLink } from './notifications'

// ---------------------------------------------------------------------------------------------------------------------- announcements
/** The kinds an announcement may be. (Missing-information and signal banners are made by the app, never by an announcement row.) */
export const ANNOUNCEMENT_KINDS = Object.freeze(['promo', 'offer', 'feature', 'maintenance', 'success', 'update', 'reminder'])
export const PLATFORMS = Object.freeze(['web', 'mobile'])

/**
 * Whether an announcement is meant for this person.
 *   audience  { platforms?, min_account_age_days?, max_account_age_days?, min_version?, max_version?, rollout_percent?, onboarding_done? }
 *             An empty or missing audience means everyone. A field with a malformed value is ignored (it never hides the announcement by accident).
 *   ctx       { platform, accountAgeMs, appVersion, userId, onboardingDone }
 * A rollout percentage is stable per person and per announcement: the same people stay in as the percentage grows.
 */
export function audienceMatches(audience, ctx, announcementKey = '') {
  const a = audience && typeof audience === 'object' && !Array.isArray(audience) ? audience : {}
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  if (Array.isArray(a.platforms) && a.platforms.length && !a.platforms.includes(ctx.platform)) return false
  const ageDays = Number.isFinite(ctx.accountAgeMs) ? ctx.accountAgeMs / DAY_MS : null
  if (ageDays != null) {
    const min = num(a.min_account_age_days)
    const max = num(a.max_account_age_days)
    if (min != null && ageDays < min) return false
    if (max != null && ageDays > max) return false
  }
  if (ctx.appVersion) {
    if (typeof a.min_version === 'string' && compareVersions(ctx.appVersion, a.min_version) < 0) return false
    if (typeof a.max_version === 'string' && compareVersions(ctx.appVersion, a.max_version) > 0) return false
  }
  if (typeof a.onboarding_done === 'boolean' && ctx.onboardingDone != null && a.onboarding_done !== ctx.onboardingDone) return false
  const pct = num(a.rollout_percent)
  if (pct != null && pct < 100) {
    if (!ctx.userId) return false
    if (bucketOf(`announcement:${announcementKey}`, ctx.userId) >= Math.max(0, pct) * (BUCKETS / 100)) return false
  }
  return true
}

/** One database row of `announcements` as a banner candidate, or null when it is for somebody else. The key is prefixed so it can never clash with an app banner. */
export function announcementBanner(row, ctx) {
  if (!row || typeof row !== 'object' || row.enabled === false) return null
  if (!ANNOUNCEMENT_KINDS.includes(row.kind)) return null
  if (!audienceMatches(row.audience, ctx, row.key)) return null
  return {
    key: `ann:${row.key}`,
    source: 'announcement',
    kind: row.kind,
    severity: row.severity ?? undefined,
    title: row.title,
    body: row.body,
    icon: row.icon ?? undefined,
    illustration: row.illustration ?? undefined,
    primary: row.cta_primary ?? null,
    secondary: row.cta_secondary ?? null,
    dismissible: row.dismissible,
    dismiss_days: row.dismiss_days, // passed as it is: null in the database means "dismissed for good", not "use the kind's usual"
    priority: row.priority ?? undefined,
    starts_at: row.starts_at ?? null,
    ends_at: row.ends_at ?? null,
    max_impressions: row.max_impressions ?? undefined,
    cooldown_hours: row.cooldown_hours ?? undefined,
  }
}
export const announcementBanners = (rows, ctx) => (rows ?? []).map((r) => announcementBanner(r, ctx)).filter(Boolean)

// -------------------------------------------------------------------------------------------------------------------------- signals
const OPEN = new Set(['pending', 'in_progress'])
const HIGH = new Set(['high', 'urgent'])
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// "Daily review: 2026-12-16" and "Daily review: 2026-12-17" are one thing on two days.
const undated = (title) => String(title ?? '').replace(/[\s:,–-]+\d{4}-\d{2}-\d{2}$/, '')
const NAMED = 2
/** Overdue tasks in one line, oldest first. A task that comes back every day is named once: "Daily review, 8 times since 16 Dec". */
export function overdueLine(tasks) {
  const sorted = [...tasks].sort((a, b) => a.due_date.localeCompare(b.due_date))
  const groups = new Map()
  for (const t of sorted) groups.set(undated(t.title), [...(groups.get(undated(t.title)) ?? []), t])
  const all = [...groups]
  if (all.length === 1 && sorted.length > 1) return `${all[0][0]}, ${sorted.length} times since ${fmtDay(sorted[0].due_date, 'd MMM')}`
  const named = all.slice(0, NAMED)
  const rest = sorted.length - named.reduce((n, [, list]) => n + list.length, 0)
  return [...named.map(([name, list]) => (list.length > 1 ? `${name} ×${list.length}` : list[0].title)), ...(rest ? [`+${rest} more`] : [])].join(' · ')
}
const isOverdueDigest = (n) => String(n.dedupe_key ?? '').startsWith('src:tasks-overdue:')

/**
 * Banners made from the person's own data.
 *   data  { tasks, goals, milestones, sessions, notifications }   (any may be missing). Pass `milestones` or `sessions` as null while they are not
 *         known (loading, or the read failed): a goal's progress is worked out from them, so nothing is said about goals until then.
 *   ctx   { today: 'YYYY-MM-DD', nowMs, recovery, bell }
 *         recovery: the path of the screen that finds new times for overdue tasks, if the app has one; bell: every screen shows the notification bell.
 * At most one banner per rule, so an enormous backlog is still one line. Each key names the thing and the day it is about, so a dismissal
 * hides today's banner but a new deadline (a different key) is shown.
 */
export function signalBanners({ tasks = [], goals = [], milestones = [], sessions = [], notifications = [] } = {}, { today, nowMs = Date.now(), recovery = null, bell = false }) {
  const out = []

  // An important reminder: the newest unread high / urgent notification from the last day.
  const important = notifications
    .filter((n) => isUnread(n, nowMs) && HIGH.has(normalizePriority(n.priority)) && nowMs - Date.parse(n.created_at) < DAY_MS)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
  if (important) {
    const overdue = isOverdueDigest(important)
    // Counted from the tasks themselves, so it is right the moment one is done. Without them (not loaded, locked) the notification speaks for itself.
    const late = overdue ? tasks.filter((t) => OPEN.has(t.status) && t.due_date && t.due_date < today) : []
    const plan = overdue && recovery
    out.push({
      key: `reminder:${important.id}`,
      source: 'signal',
      kind: 'reminder',
      title: late.length ? plural(late.length, 'overdue task') : important.title,
      body: late.length ? overdueLine(late) : (important.body ?? ''),
      ...(overdue ? { icon: 'clock' } : {}),
      priority: normalizePriority(important.priority) === 'urgent' ? 85 : 75,
      primary: { label: plan ? 'Plan them' : 'Open', action: { type: 'route', to: plan ? recovery : safeLink(important.link) } },
      secondary: bell ? null : { label: 'All notifications', action: { type: 'drawer', drawer: 'notifications' } },
      hide_on: overdue ? ['/planner', ...(recovery ? [recovery] : [])] : [], // those pages show the overdue tasks themselves
    })
  }

  // High-priority tasks due today or tomorrow.
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
  const due = tasks.filter((t) => OPEN.has(t.status) && HIGH.has(t.priority) && t.due_date && t.due_date >= today && t.due_date <= tomorrow)
  const dueToday = due.filter((t) => t.due_date === today)
  if (due.length) {
    const first = dueToday.length ? dueToday : due
    const when = dueToday.length ? 'today' : 'tomorrow'
    out.push({
      key: `deadline:tasks:${first[0].due_date}:${when}`, // "tomorrow" and "today" are dismissed apart
      source: 'signal',
      kind: 'deadline',
      title: `${plural(first.length, 'high-priority task')} due ${when}`,
      body: first.slice(0, 2).map((t) => t.title).join(' · ') + (first.length > 2 ? ` · +${first.length - 2} more` : ''),
      priority: dueToday.length ? 72 : 66,
      primary: { label: 'Open planner', action: { type: 'route', to: '/planner' } },
    })
  }

  // The goal whose due date is closest (within a week) and that is not nearly done.
  const live = milestones && sessions ? goals.filter((g) => g.status === 'active') : []
  const pct = (g) => goalPercent(g, milestones, sessions).percent
  const soon = live
    .filter((g) => g.due_date && g.due_date >= today && diffDays(g.due_date, today) <= 7 && pct(g) < 100)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))[0]
  if (soon) {
    const left = diffDays(soon.due_date, today)
    out.push({
      key: `deadline:goal:${soon.id}:${soon.due_date}`,
      source: 'signal',
      kind: 'deadline',
      title: `“${soon.title}” is due ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}`,
      body: `${pct(soon)}% complete.`,
      priority: left <= 1 ? 71 : 64,
      primary: { label: 'Open goals', action: { type: 'route', to: '/goals' } },
    })
  }

  // The goal furthest behind its own timeline: overdue, or well behind where the calendar says it should be.
  let worst = null
  for (const g of live) {
    const p = pct(g)
    if (isOverdue(g, today) && p < 100) {
      const gap = 100 + diffDays(today, g.due_date)
      if (!worst || gap > worst.gap) worst = { g, gap, why: 'overdue', p }
      continue
    }
    const start = g.start_date ?? (g.created_at ? g.created_at.slice(0, 10) : null)
    if (!g.due_date || !start || g.due_date <= today) continue
    const span = diffDays(g.due_date, start)
    if (span < 14) continue
    const elapsed = Math.min(100, Math.max(0, (diffDays(today, start) / span) * 100))
    const gap = elapsed - p
    if (elapsed >= 50 && gap >= 25 && (!worst || gap > worst.gap)) worst = { g, gap, why: 'behind', p, elapsed: Math.round(elapsed) }
  }
  if (worst) {
    const { g, why, p, elapsed } = worst
    out.push({
      key: `goalwarn:${g.id}`,
      source: 'signal',
      kind: 'goal_warning',
      title: why === 'overdue' ? `“${g.title}” is overdue` : `“${g.title}” is falling behind`,
      body: why === 'overdue' ? `It was due ${g.due_date} and is ${p}% complete.` : `${elapsed}% of the time has passed and it is ${p}% complete.`,
      primary: { label: 'Review goal', action: { type: 'route', to: '/goals' } },
    })
  }
  return out
}
