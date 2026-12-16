import { normalizeAction, normalizeBanner, MAX_BODY, MAX_LABEL, MAX_TITLE } from '@lifetrack/core/banners'
import { ANNOUNCEMENT_KINDS, announcementBanner } from '@lifetrack/core/bannerSources'

/** Plain-language names for the kinds an announcement may be. */
export const KIND_OPTIONS = [
  { value: 'promo', label: 'Announcement' },
  { value: 'feature', label: 'New feature' },
  { value: 'offer', label: 'Offer' },
  { value: 'maintenance', label: 'Maintenance notice' },
  { value: 'update', label: 'App update' },
  { value: 'success', label: 'Good news' },
  { value: 'reminder', label: 'Important reminder' },
]

export const BLANK_FORM = Object.freeze({
  key: '',
  kind: 'promo',
  title: '',
  body: '',
  link: '',
  cta_label: '',
  starts: '',
  ends: '',
  priority: '20',
  web: true,
  mobile: true,
  min_age: '',
  rollout: '',
  dismissible: true,
})

const startOfDay = (d) => (d ? new Date(`${d}T00:00:00`).toISOString() : null)
const endOfDay = (d) => (d ? new Date(`${d}T23:59:59`).toISOString() : null)
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA') : '') // YYYY-MM-DD in the viewer's zone
const intOrNull = (v) => (String(v).trim() === '' ? null : Number(v))

/**
 * The form as an `announcements` row, or the problems (one message per field). Nothing is sent until there are none.
 * When editing, `f.source` is the stored row (see `rowToForm`): what the form does not show, or shows only roughly (a time as a day), is kept as it
 * was unless the person changed that field, so fixing a typo never widens who sees it or when.
 */
export function formToRow(f) {
  const errors = {}
  const src = f.source ?? null
  const before = src ? rowToForm(src) : null
  const unchanged = (...fields) => !!before && fields.every((k) => String(f[k]).trim() === String(before[k]).trim())
  const key = f.key.trim()
  if (!/^[a-z0-9][a-z0-9_.-]{0,59}$/.test(key)) errors.key = 'Use lowercase letters, numbers, dots, dashes or underscores (up to 60)'
  if (!ANNOUNCEMENT_KINDS.includes(f.kind)) errors.kind = 'Pick a kind'
  const title = f.title.trim()
  if (!title) errors.title = 'Add a title'
  else if (title.length > MAX_TITLE) errors.title = `Keep it under ${MAX_TITLE} characters`
  if (f.body.trim().length > MAX_BODY) errors.body = `Keep it under ${MAX_BODY} characters`

  let cta = null
  const link = f.link.trim()
  if (unchanged('link', 'cta_label')) cta = src.cta_primary ?? null
  else if (link || f.cta_label.trim()) {
    const label = f.cta_label.trim()
    const action = normalizeAction(link.startsWith('/') ? { type: 'route', to: link } : { type: 'url', href: link })
    if (!label || label.length > MAX_LABEL) errors.cta_label = `Add button text (up to ${MAX_LABEL} characters)`
    if (!action) errors.link = 'Use an app path such as /finance, or a full https:// link'
    if (label && action && !errors.cta_label) cta = { label, action }
  }
  const starts = unchanged('starts') ? (src.starts_at ?? null) : startOfDay(f.starts)
  const ends = unchanged('ends') ? (src.ends_at ?? null) : endOfDay(f.ends)
  if (starts && ends && Date.parse(ends) <= Date.parse(starts)) errors.ends = 'The end must be after the start'
  const priority = Number(f.priority)
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) errors.priority = 'A whole number from 0 to 100'
  const min = intOrNull(f.min_age)
  if (min != null && (!Number.isInteger(min) || min < 0 || min > 3650)) errors.min_age = 'A number of days, 0 or more'
  const rollout = intOrNull(f.rollout)
  if (rollout != null && (!Number.isInteger(rollout) || rollout < 1 || rollout > 100)) errors.rollout = 'A percentage from 1 to 100'
  if (!f.web && !f.mobile) errors.web = 'Choose at least one app'

  const { platforms: _p, min_account_age_days: _a, rollout_percent: _r, ...audience } = src?.audience ?? {} // the rest is not on the form
  if (f.web !== f.mobile) audience.platforms = [f.web ? 'web' : 'mobile']
  if (min != null && !errors.min_age) audience.min_account_age_days = min
  if (rollout != null && rollout < 100 && !errors.rollout) audience.rollout_percent = rollout

  const row = {
    key,
    kind: f.kind,
    title,
    body: f.body.trim(),
    cta_primary: cta,
    cta_secondary: src?.cta_secondary ?? null,
    dismissible: f.dismissible,
    priority,
    starts_at: starts,
    ends_at: ends,
    audience,
    enabled: true,
  }
  return { row, errors, valid: Object.keys(errors).length === 0 }
}

/** An `announcements` row back into the form, for editing. */
export function rowToForm(r) {
  const a = r.audience ?? {}
  const platforms = Array.isArray(a.platforms) && a.platforms.length ? a.platforms : ['web', 'mobile']
  const act = r.cta_primary?.action
  return {
    source: r,
    key: r.key,
    kind: r.kind,
    title: r.title,
    body: r.body ?? '',
    link: act?.type === 'route' ? act.to : (act?.href ?? ''),
    cta_label: r.cta_primary?.label ?? '',
    starts: dayOf(r.starts_at),
    ends: dayOf(r.ends_at),
    priority: String(r.priority ?? 20),
    web: platforms.includes('web'),
    mobile: platforms.includes('mobile'),
    min_age: a.min_account_age_days != null ? String(a.min_account_age_days) : '',
    rollout: a.rollout_percent != null ? String(a.rollout_percent) : '',
    dismissible: r.dismissible !== false,
  }
}

/** What the announcement would look like in the banner slot (the same validation the apps apply), or null when it is not valid yet. */
export const previewBanner = (row) => normalizeBanner(announcementBanner({ ...row, enabled: true, audience: {} }, { platform: 'web' })) // whoever it is for
