// The smart banner engine: what a banner is, which ones may be shown, and in what order. Pure: the web app and the phone run this same file, so the
// two always agree on what the person should see. Nothing here touches the screen, the clock or the network; they are all passed in.
//
// Vocabulary
//   candidate  a banner someone proposes (missing-information rules, a server announcement, a deadline signal, a one-off local message).
//   banner     a candidate that passed `normalizeBanner`: every field present, valid and bounded.
//   state      what this person did about banners (dismissed, seen, skipped...). Stored on the account (user_settings.banner_state) so every device agrees.
//   tier       how loud a banner is. Only the loudest tier present is shown, so a promotion never sits beside a warning.

// -------------------------------------------------------------------------------------------------------------------------------- kinds
/**
 * Every kind of banner, with the defaults a candidate gets when it does not say.
 *   dismissDays   how long a dismissal lasts (null = for good; 0 = until the banner's key changes, i.e. never re-shown for the same key).
 *   maxImpressions / cooldownHours   how often a banner may START showing (once per app session; see `selectBanners`). null / 0 = no limit.
 */
export const BANNER_KINDS = Object.freeze({
  missing_info: { label: 'Missing information', severity: 'warning', priority: 60, dismissDays: 3, group: 'setup' },
  profile_completion: { label: 'Profile completion', severity: 'info', priority: 62, dismissDays: 7, group: 'setup' },
  promo: { label: 'Announcement', severity: 'promo', priority: 20, dismissDays: null, maxImpressions: 3, cooldownHours: 24 },
  offer: { label: 'Offer', severity: 'promo', priority: 25, dismissDays: null, maxImpressions: 5, cooldownHours: 12 },
  feature: { label: 'New feature', severity: 'info', priority: 30, dismissDays: null, maxImpressions: 4, cooldownHours: 12 },
  reminder: { label: 'Reminder', severity: 'warning', priority: 75, dismissDays: 1 },
  deadline: { label: 'Deadline', severity: 'warning', priority: 70, dismissDays: 1 },
  goal_warning: { label: 'Goal progress', severity: 'warning', priority: 55, dismissDays: 3 },
  success: { label: 'Success', severity: 'success', priority: 40, dismissDays: null },
  maintenance: { label: 'Maintenance', severity: 'critical', priority: 90, dismissDays: null },
  update: { label: 'App update', severity: 'info', priority: 65, dismissDays: 1 },
})
export const BANNER_KIND_KEYS = Object.freeze(Object.keys(BANNER_KINDS))
export const SEVERITIES = Object.freeze(['info', 'success', 'warning', 'critical', 'promo'])
/** How loud each severity is. Only banners of the highest tier present are shown (see `selectBanners`). */
const TIER = { critical: 3, warning: 2, info: 1, success: 1, promo: 0 }
export const tierOf = (severity) => TIER[severity] ?? 0
/** Icons a banner may name. Platform code maps each to its own icon set; an unknown name falls back to the kind's icon. */
export const BANNER_ICONS = Object.freeze(['info', 'user', 'wallet', 'dumbbell', 'target', 'clock', 'bell', 'sparkles', 'gift', 'rocket', 'alert', 'check', 'wrench', 'download', 'calendar', 'flag', 'heart'])
export const KIND_ICON = Object.freeze({ missing_info: 'user', profile_completion: 'sparkles', promo: 'sparkles', offer: 'gift', feature: 'rocket', reminder: 'bell', deadline: 'calendar', goal_warning: 'flag', success: 'check', maintenance: 'wrench', update: 'download' })
/** Small built-in pictures a banner may show. A name rather than a URL, so no promotion can pull in an image from somewhere else. */
export const ILLUSTRATIONS = Object.freeze(['rocket', 'trophy', 'gift', 'chart', 'shield', 'sparkle'])

export const MAX_TITLE = 90
export const MAX_BODY = 280
export const MAX_LABEL = 28
export const DAY_MS = 86_400_000

// ------------------------------------------------------------------------------------------------------------------------------ actions
/**
 * What a button does. Always one of a fixed set, never free text, so a banner from the server can open a screen but cannot run anything:
 *   route    go to an app path ("/finance")           url     open an https link in the browser
 *   modal    open a built-in dialog (missing-info, setup-checklist, whats-new)      drawer   open the notifications drawer
 *   skip     stop asking about a setup section        dismiss  close this banner
 * Returns null for anything else (so a button with a bad action is dropped rather than shown dead).
 */
export function normalizeAction(raw) {
  if (!raw || typeof raw !== 'object') return null
  switch (raw.type) {
    case 'route':
      return typeof raw.to === 'string' && /^\/(?![/\\])[\w\-./?=&#%]*$/.test(raw.to) && raw.to.length <= 200 ? { type: 'route', to: raw.to } : null
    case 'url': {
      if (typeof raw.href !== 'string' || raw.href.length > 500) return null
      try {
        const u = new URL(raw.href)
        return u.protocol === 'https:' ? { type: 'url', href: u.href } : null
      } catch {
        return null
      }
    }
    case 'modal':
      return MODALS.includes(raw.modal) ? { type: 'modal', modal: raw.modal, ...(typeof raw.section === 'string' && /^[a-z_]{1,30}$/.test(raw.section) ? { section: raw.section } : {}) } : null
    case 'drawer':
      return raw.drawer === 'notifications' ? { type: 'drawer', drawer: 'notifications' } : null
    case 'skip':
      return typeof raw.section === 'string' && /^[a-z_]{1,30}$/.test(raw.section) ? { type: 'skip', section: raw.section } : null
    case 'dismiss':
      return { type: 'dismiss' }
    default:
      return null
  }
}
export const MODALS = Object.freeze(['missing-info', 'setup-checklist', 'whats-new'])

/** `{ label, action }` or null. A button needs both a readable label and a valid action. */
export function normalizeCta(raw) {
  if (!raw || typeof raw !== 'object') return null
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, MAX_LABEL) : ''
  const action = normalizeAction(raw.action)
  return label && action ? { label, action } : null
}

// ------------------------------------------------------------------------------------------------------------------------------ banners
const ms = (v) => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Date.parse(v)
  return Number.isFinite(n) ? n : null
}
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const intIn = (v, min, max, fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback)

/**
 * A complete, valid banner, or null when the candidate cannot be shown (no key, no title, unknown kind, already ended before it began...).
 * Unknown fields are dropped. `key` is what dismissals and impressions are remembered by, so it must stay the same for the same message.
 */
export function normalizeBanner(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = BANNER_KIND_KEYS.includes(raw.kind) ? raw.kind : null
  const key = typeof raw.key === 'string' && /^[\w:.\-@]{1,120}$/.test(raw.key) ? raw.key : null
  const title = text(raw.title, MAX_TITLE)
  if (!kind || !key || !title) return null
  const d = BANNER_KINDS[kind]
  const startsAt = ms(raw.starts_at)
  const endsAt = ms(raw.ends_at)
  if (startsAt != null && endsAt != null && endsAt <= startsAt) return null
  const dismissible = raw.dismissible !== false
  return {
    key,
    kind,
    severity: SEVERITIES.includes(raw.severity) ? raw.severity : d.severity,
    title,
    body: text(raw.body, MAX_BODY),
    icon: BANNER_ICONS.includes(raw.icon) ? raw.icon : KIND_ICON[kind],
    illustration: ILLUSTRATIONS.includes(raw.illustration) ? raw.illustration : null,
    primary: normalizeCta(raw.primary),
    secondary: normalizeCta(raw.secondary),
    dismissible,
    // null = a dismissal lasts for good; a number of days otherwise. 0 means "until the key changes" and is stored as a very long time.
    dismissDays: raw.dismiss_days === null ? null : intIn(raw.dismiss_days, 0, 3650, d.dismissDays),
    priority: intIn(raw.priority, 0, 100, d.priority),
    startsAt,
    endsAt,
    group: typeof raw.group === 'string' && /^[\w\-]{1,40}$/.test(raw.group) ? raw.group : (d.group ?? null),
    maxImpressions: raw.max_impressions === null ? null : intIn(raw.max_impressions, 1, 1000, d.maxImpressions ?? null),
    cooldownHours: intIn(raw.cooldown_hours, 0, 24 * 365, d.cooldownHours ?? 0),
    hideOn: Array.isArray(raw.hide_on) ? raw.hide_on.filter((p) => typeof p === 'string' && p.startsWith('/')).slice(0, 10) : [],
    source: ['missing-info', 'announcement', 'signal', 'local'].includes(raw.source) ? raw.source : 'local',
  }
}

/** Whether a banner's own dates allow it now (not before it starts, not once it ended). */
export const isLive = (b, nowMs) => (b.startsAt == null || b.startsAt <= nowMs) && (b.endsAt == null || b.endsAt > nowMs)

// ------------------------------------------------------------------------------------------------------------------------------- its place
/** A notice that something is wrong, and the answer to something the person has just done. */
const cannotWait = (b) => b.severity === 'critical' || b.source === 'local'
/** What is chosen this soon after a page was opened belongs to that page. */
export const PAGE_OPENS_MS = 400
/**
 * Whether the slot at the top of a page is open. The choice is made seconds after the app has started, and a banner put in then pushes the page down under a
 * finger that is about to tap something. So the slot does not open on a page in use: the banner comes with the next page, or while the app is out of sight.
 * Once open it stays, until there is nothing left to show.
 */
export const slotOpen = ({ banners, inUse, wasOpen }) => banners.length > 0 && (wasOpen || !inUse || banners.some(cannotWait))

// -------------------------------------------------------------------------------------------------------------------------------- state
export const STATE_LIMITS = Object.freeze({ dismissed: 150, seen: 150, tips: 60 })
export const DEFAULT_PREFS = Object.freeze({ promotions: true, tips: true })

const newest = (obj, by, cap) => Object.fromEntries(Object.entries(obj).sort((a, b) => by(b[1]) - by(a[1])).slice(0, cap))
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v)
const stamp = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0)
const keyOk = (k) => typeof k === 'string' && k.length > 0 && k.length <= 120

/** The saved state, always valid: anything stored by an older version, edited by hand or written by another device becomes this shape. */
export function normalizeBannerState(raw) {
  const r = isObj(raw) ? raw : {}
  const dismissed = {}
  for (const [k, v] of Object.entries(isObj(r.dismissed) ? r.dismissed : {})) {
    if (!keyOk(k) || !isObj(v) || !stamp(v.at)) continue
    dismissed[k] = { at: stamp(v.at), until: v.until == null ? null : stamp(v.until) || null }
  }
  const seen = {}
  for (const [k, v] of Object.entries(isObj(r.seen) ? r.seen : {})) {
    if (!keyOk(k) || !isObj(v) || !Number.isInteger(v.n) || v.n < 1) continue
    seen[k] = { n: Math.min(v.n, 10_000), last: stamp(v.last) }
  }
  const skipped = {}
  const resetAt = stamp(r.resetAt)
  for (const [k, v] of Object.entries(isObj(r.skipped) ? r.skipped : {})) {
    if (!/^[a-z_]{1,40}$/.test(k) || !isObj(v) || !stamp(v.at)) continue
    // A skip made before "show everything again" is over, including one that only arrives from another device afterwards.
    skipped[k] = { at: stamp(v.at), on: v.on !== false && stamp(v.at) >= resetAt }
  }
  const tips = {}
  for (const [k, v] of Object.entries(isObj(r.tips) ? r.tips : {})) if (keyOk(k) && stamp(v)) tips[k] = stamp(v)
  const p = isObj(r.prefs) ? r.prefs : {}
  return prune({
    v: 1,
    dismissed,
    seen,
    skipped,
    tips,
    whatsnew: typeof r.whatsnew === 'string' && /^\d+(\.\d+){0,3}$/.test(r.whatsnew) ? r.whatsnew : '',
    prefs: { promotions: p.promotions !== false, tips: p.tips !== false },
    prefsAt: stamp(r.prefsAt),
    resetAt,
    at: stamp(r.at),
  })
}

/** Keeps the saved state small: old dismissals that have run out are forgotten, and each list is capped (newest kept). */
function prune(s, nowMs = Date.now()) {
  const dismissed = Object.fromEntries(Object.entries(s.dismissed).filter(([, v]) => v.until == null || v.until > nowMs - 7 * DAY_MS))
  return {
    ...s,
    dismissed: newest(dismissed, (v) => v.at, STATE_LIMITS.dismissed),
    seen: newest(s.seen, (v) => v.last, STATE_LIMITS.seen),
    tips: newest(s.tips, (v) => v, STATE_LIMITS.tips),
  }
}

export const EMPTY_STATE = Object.freeze(normalizeBannerState({}))

/**
 * Two copies of the state (this device, the account) become one. Each entry keeps whichever side is newer, counters keep the larger value, so
 * merging is commutative and idempotent: devices that exchange copies in any order end up identical.
 */
export function mergeBannerState(a, b) {
  const x = normalizeBannerState(a)
  const y = normalizeBannerState(b)
  const pick = (p, q, at) => (!p ? q : !q ? p : at(q) > at(p) ? q : p)
  const dismissed = {}
  for (const k of new Set([...Object.keys(x.dismissed), ...Object.keys(y.dismissed)])) dismissed[k] = pick(x.dismissed[k], y.dismissed[k], (v) => v.at)
  const skipped = {}
  for (const k of new Set([...Object.keys(x.skipped), ...Object.keys(y.skipped)])) skipped[k] = pick(x.skipped[k], y.skipped[k], (v) => v.at)
  const seen = {}
  for (const k of new Set([...Object.keys(x.seen), ...Object.keys(y.seen)])) {
    const p = x.seen[k]
    const q = y.seen[k]
    seen[k] = p && q ? { n: Math.max(p.n, q.n), last: Math.max(p.last, q.last) } : (p ?? q)
  }
  const tips = {}
  for (const k of new Set([...Object.keys(x.tips), ...Object.keys(y.tips)])) tips[k] = Math.max(x.tips[k] ?? 0, y.tips[k] ?? 0)
  const prefsFrom = y.prefsAt > x.prefsAt ? y : x
  // Normalized once more, so that the newer side's "show everything again" also ends the older side's skips.
  return normalizeBannerState({
    v: 1,
    dismissed,
    seen,
    skipped,
    tips,
    whatsnew: compareVersions(x.whatsnew, y.whatsnew) >= 0 ? x.whatsnew : y.whatsnew,
    prefs: { ...prefsFrom.prefs },
    prefsAt: Math.max(x.prefsAt, y.prefsAt),
    resetAt: Math.max(x.resetAt, y.resetAt),
    at: Math.max(x.at, y.at),
  })
}

/** Version strings such as "2.9.17" compared number by number; anything not a version sorts lowest. */
export function compareVersions(a, b) {
  const parts = (v) => (typeof v === 'string' && /^\d+(\.\d+){0,3}$/.test(v) ? v.split('.').map(Number) : null)
  const p = parts(a)
  const q = parts(b)
  if (!p || !q) return p ? 1 : q ? -1 : 0
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    const d = (p[i] ?? 0) - (q[i] ?? 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

// ------------------------------------------------------------------------------------------------------------------- state: the changes
const touch = (s, nowMs) => ({ ...s, at: Math.max(s.at, nowMs) })
const FOREVER_DAYS = 3650

/** Hide a banner. How long depends on the banner (`dismissDays`): a number of days, or for good. */
export function dismissBanner(state, banner, nowMs) {
  const s = normalizeBannerState(state)
  const until = banner.dismissDays == null || banner.dismissDays === 0 ? null : nowMs + banner.dismissDays * DAY_MS
  return prune(touch({ ...s, dismissed: { ...s.dismissed, [banner.key]: { at: nowMs, until } } }, nowMs), nowMs)
}
/** Whether a stored dismissal still hides the banner. A "reset" (see `resetDismissals`) cancels every dismissal made before it. */
export function isDismissed(state, key, nowMs) {
  const d = state.dismissed[key]
  if (!d || d.at <= state.resetAt) return false
  return d.until == null || d.until > nowMs
}
/** Count one impression: the banner started showing. */
export function recordImpression(state, key, nowMs) {
  const s = normalizeBannerState(state)
  const prev = s.seen[key]
  return prune(touch({ ...s, seen: { ...s.seen, [key]: { n: (prev?.n ?? 0) + 1, last: nowMs } } }, nowMs), nowMs)
}
/** The person said "don't ask about this": the fields (or setup section) are never offered again by a banner. They can undo it in the setup checklist. */
export function setSkipped(state, fieldKeys, on, nowMs) {
  const s = normalizeBannerState(state)
  const skipped = { ...s.skipped }
  for (const k of fieldKeys) skipped[k] = { at: nowMs, on }
  return touch({ ...s, skipped }, nowMs)
}
export const isSkipped = (state, fieldKey) => state.skipped[fieldKey]?.on === true
/** A one-time hint has been shown / dismissed. */
export function markTip(state, id, nowMs) {
  const s = normalizeBannerState(state)
  return prune(touch({ ...s, tips: { ...s.tips, [id]: nowMs } }, nowMs), nowMs)
}
export const tipSeen = (state, id) => state.tips[id] != null
/** The release notes for this version have been seen. */
export const markWhatsNewSeen = (state, version, nowMs) => {
  const s = normalizeBannerState(state)
  return compareVersions(version, s.whatsnew) > 0 ? touch({ ...s, whatsnew: version }, nowMs) : s
}
export const setBannerPrefs = (state, change, nowMs) => {
  const s = normalizeBannerState(state)
  return touch({ ...s, prefs: { ...s.prefs, ...Object.fromEntries(Object.entries(change).filter(([k]) => k in DEFAULT_PREFS).map(([k, v]) => [k, v !== false])) }, prefsAt: nowMs }, nowMs)
}
/** "Show everything again": every dismissal and skip made so far stops counting, on every device. */
export function resetDismissals(state, nowMs) {
  const s = normalizeBannerState(state)
  return touch({ ...s, resetAt: nowMs, skipped: Object.fromEntries(Object.keys(s.skipped).map((k) => [k, { at: nowMs, on: false }])) }, nowMs)
}

// --------------------------------------------------------------------------------------------------------------------------- selection
export const DEFAULT_POLICY = Object.freeze({
  /** How many banners may share the one banner slot (the carousel). */
  maxVisible: 3,
  /** Kinds a person can switch off in their preferences. */
  promoKinds: ['promo', 'offer', 'feature'],
})

/**
 * Which banners to show now.
 *
 *   candidates  anything proposed (raw or normalized).
 *   ctx.nowMs   the time.   ctx.state   the saved state.   ctx.path   the current screen's path, for `hideOn`.
 *   ctx.session { shown: Set<key> } what this app session already started showing (a banner shown this session keeps showing until dismissed, so it
 *               does not vanish mid-visit just because its cooldown began).
 *
 * The rules, in order. Each dropped banner is reported with its reason, so tests and the debug view can explain why something is not shown.
 *   1 invalid                  not a valid banner
 *   2 not-started / expired    outside its start and end dates
 *   3 duplicate                the same key twice (the higher priority wins)
 *   4 opted-out                a promotion, offer or feature announcement the person switched off in their preferences
 *   5 dismissed                dismissed, and the dismissal has not run out
 *   6 hidden-here              the banner asks not to show on this screen
 *   7 frequency                a promotion that reached its impression limit, or is cooling down since the last time
 *   8 same-group               one banner per group (setup banners: the highest priority only)
 *   9 outranked                a quieter tier while a louder one is present
 *   10 over-limit              beyond the carousel size
 * Order: higher priority first, then louder severity, then the one that ends soonest, then the key (so the order never flickers).
 *
 * @returns {{ visible: NonNullable<ReturnType<typeof normalizeBanner>>[], hidden: { key: string, reason: string }[] }}
 */
export function selectBanners(candidates, { nowMs, state = EMPTY_STATE, path = '', session = { shown: new Set() } }, policy = DEFAULT_POLICY) {
  const hidden = []
  const drop = (b, reason) => hidden.push({ key: b?.key ?? '?', reason })
  const st = normalizeBannerState(state)
  let list = []
  for (const raw of candidates ?? []) {
    const b = normalizeBanner(raw)
    if (!b) drop(raw, 'invalid')
    else list.push(b)
  }
  list = list.filter((b) => (isLive(b, nowMs) ? true : (drop(b, b.startsAt != null && b.startsAt > nowMs ? 'not-started' : 'expired'), false)))

  const order = (x, y) => y.priority - x.priority || tierOf(y.severity) - tierOf(x.severity) || (x.endsAt ?? Infinity) - (y.endsAt ?? Infinity) || (x.key < y.key ? -1 : 1)
  list.sort(order)
  const seenKeys = new Set()
  list = list.filter((b) => (seenKeys.has(b.key) ? (drop(b, 'duplicate'), false) : (seenKeys.add(b.key), true)))

  list = list.filter((b) => (policy.promoKinds.includes(b.kind) && !(b.severity === 'critical') && st.prefs.promotions === false ? (drop(b, 'opted-out'), false) : true))
  list = list.filter((b) => (isDismissed(st, b.key, nowMs) ? (drop(b, 'dismissed'), false) : true))
  list = list.filter((b) => (b.hideOn.some((p) => path === p || path.startsWith(p + '/')) ? (drop(b, 'hidden-here'), false) : true))
  list = list.filter((b) => {
    if (session.shown.has(b.key)) return true
    const seen = st.seen[b.key]
    if (!seen) return true
    if (b.maxImpressions != null && seen.n >= b.maxImpressions) return (drop(b, 'frequency'), false)
    if (b.cooldownHours > 0 && nowMs - seen.last < b.cooldownHours * 3_600_000) return (drop(b, 'frequency'), false)
    return true
  })
  const groups = new Set()
  list = list.filter((b) => {
    if (!b.group) return true
    if (groups.has(b.group)) return (drop(b, 'same-group'), false)
    groups.add(b.group)
    return true
  })
  const top = Math.max(-1, ...list.map((b) => tierOf(b.severity)))
  list = list.filter((b) => (tierOf(b.severity) < top ? (drop(b, 'outranked'), false) : true))
  const visible = list.slice(0, policy.maxVisible)
  for (const b of list.slice(policy.maxVisible)) drop(b, 'over-limit')
  return { visible, hidden }
}

/** Keys that are about to be shown for the first time this session: the caller records one impression for each. */
export const newlyShown = (visible, session) => visible.filter((b) => !session.shown.has(b.key))
