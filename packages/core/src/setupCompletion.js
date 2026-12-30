// Missing-information detection: which things LifeTrack still does not know about a person, what to ask for each, how to check the answers, and
// which writes to make. Pure: the web app and the phone run this file; the screens only render fields and apply the planned writes.
//
// A "section" is one area of setup (profile, finance, fitness, career, routine) and a "field" is one thing in it. A field is `done` when the account
// already holds an answer. A person can also "skip" a field (they chose not to say): a skipped field is never offered by a banner again, but it still
// counts as not done in the completion percentage and can be taken up later from the setup checklist.
import { parseMoney, timeToMinutes } from '@lifetrack/utils'
import { DAY_MS, KIND_ICON, isSkipped } from './banners'
import { tableClosed } from './moduleLocks'

const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
const hasText = (v) => typeof v === 'string' && v.trim().length > 0

/**
 * The areas of setup, in the order they are offered. `priority` decides which one's banner wins when several are missing.
 * `done(snapshot)` says whether a field already has an answer; `check(value, values)` returns an error message or ''.
 */
export const SETUP_SECTIONS = Object.freeze([
  {
    key: 'profile',
    label: 'Profile',
    icon: 'user',
    route: '/settings',
    priority: 60,
    title: 'Add your name',
    blurb: 'So LifeTrack can greet you properly.',
    fields: [
      {
        key: 'display_name',
        label: 'Your name',
        kind: 'text',
        placeholder: 'e.g. Priya',
        done: (s) => hasText(s.displayName),
        check: (v) => (!hasText(v) ? 'Enter your name' : v.trim().length > 80 ? 'Use 80 characters or fewer' : ''),
      },
    ],
  },
  {
    key: 'routine',
    label: 'Daily routine',
    icon: 'clock',
    route: '/settings',
    priority: 50,
    title: 'Set your daily routine',
    blurb: 'Your wake-up and bedtime shape your sleep goal and reminders.',
    fields: [
      {
        key: 'wake',
        label: 'Wake-up time',
        kind: 'time',
        done: (s) => isTime(s.settings?.habit_prefs?.routine?.wake),
        // Compared with a bedtime saved earlier; when both are being typed, the bedtime field reports the clash.
        check: (v, all, asked) => (!isTime(v) ? 'Pick a time' : !asked.includes('bedtime') && v === all?.bedtime ? 'Bedtime and wake-up time can’t be the same' : ''),
      },
      {
        key: 'bedtime',
        label: 'Bedtime',
        kind: 'time',
        done: (s) => isTime(s.settings?.habit_prefs?.routine?.bedtime),
        check: (v, all) => (!isTime(v) ? 'Pick a time' : v === all?.wake ? 'Bedtime and wake-up time can’t be the same' : ''),
      },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: 'wallet',
    route: '/finance',
    priority: 45,
    title: 'Set a monthly budget',
    blurb: 'A budget lets LifeTrack warn you before you overspend.',
    fields: [
      {
        key: 'monthly_budget',
        label: 'Monthly budget',
        kind: 'money',
        placeholder: 'e.g. 30000',
        done: (s) => (s.settings?.monthly_budget_paise ?? 0) > 0,
        check: (v) => {
          const p = parseMoney(v)
          return p == null ? 'Enter an amount, like 30000' : p <= 0 ? 'The budget must be more than zero' : p > 100_000_000_000 ? 'That is more than we can store' : ''
        },
      },
    ],
  },
  {
    key: 'fitness',
    label: 'Fitness',
    tables: ['health_logs'],
    icon: 'dumbbell',
    route: '/fitness',
    priority: 40,
    title: 'Add your weight',
    blurb: 'Your starting weight is what progress is measured from.',
    fields: [
      {
        key: 'weight_kg',
        label: 'Current weight (kg)',
        kind: 'number',
        placeholder: 'e.g. 68.5',
        done: (s) => (s.healthLogs ?? []).some((l) => l.weight_kg != null),
        check: (v) => {
          const n = Number(String(v).trim())
          return !String(v).trim() || !Number.isFinite(n) ? 'Enter your weight in kilograms' : n < 20 || n > 500 ? 'Weight must be between 20 and 500 kg' : ''
        },
      },
    ],
  },
  {
    key: 'career',
    label: 'Career',
    tables: ['goals'],
    icon: 'target',
    route: '/goals',
    priority: 35,
    title: 'Set a career goal',
    blurb: 'One goal is enough to start tracking progress.',
    fields: [
      {
        key: 'career_goal',
        label: 'Your career goal',
        kind: 'text',
        placeholder: 'e.g. Become a senior engineer',
        done: (s) => (s.goals ?? []).some((g) => g.category === 'Career'),
        check: (v) => (!hasText(v) ? 'Describe your goal' : v.trim().length > 120 ? 'Use 120 characters or fewer' : ''),
      },
    ],
  },
])
export const sectionOf = (key) => SETUP_SECTIONS.find((s) => s.key === key) ?? null
/** The skip flags are stored per field as "section.field", so two sections can both have a field called, say, `goal`. */
export const skipKey = (sectionKey, fieldKey) => `${sectionKey}_${fieldKey}`

/**
 * Where the person stands. `snapshot`: { displayName, settings, goals, healthLogs }. `state` supplies the skips. `closed` lists the modules the person
 * has locked right now: a section that needs a locked module's data is left out entirely (its data cannot be read, so "missing" would be a guess).
 * In the result, `open` lists the sections that still have a field to ask about: not done and not skipped.
 * @param {any} snapshot
 * @param {any} state
 * @param {{ closed?: string[] }} [opts]
 */
export function completionOf(snapshot, state, { closed = [] } = {}) {
  const sections = SETUP_SECTIONS.filter((sec) => !(sec.tables ?? []).some((t) => tableClosed(closed, t))).map((sec) => {
    const fields = sec.fields.map((f) => {
      const done = f.done(snapshot)
      const skipped = !done && !!state && isSkipped(state, skipKey(sec.key, f.key))
      return { key: f.key, label: f.label, kind: f.kind, done, skipped }
    })
    const doneCount = fields.filter((f) => f.done).length
    const ask = fields.filter((f) => !f.done && !f.skipped)
    return {
      key: sec.key,
      label: sec.label,
      icon: sec.icon,
      route: sec.route,
      priority: sec.priority,
      fields,
      doneCount,
      total: fields.length,
      complete: doneCount === fields.length,
      ask,
      skippedCount: fields.filter((f) => f.skipped).length,
    }
  })
  const total = sections.reduce((n, s) => n + s.total, 0)
  const doneCount = sections.reduce((n, s) => n + s.doneCount, 0)
  return {
    sections,
    total,
    doneCount,
    percent: total ? Math.round((doneCount / total) * 100) : 100,
    open: sections.filter((s) => s.ask.length).sort((a, b) => b.priority - a.priority),
    complete: doneCount === total,
  }
}

// ---------------------------------------------------------------------------------------------------------------------------- the form
/** The fields to put in a section's form: only those still missing (not done), whether or not they were skipped, so a skipped one can be taken up again.
 * @param {any} snapshot
 * @param {string} sectionKey
 * @param {{ includeSkipped?: boolean, state?: any }} [opts]
 */
export function formFields(snapshot, sectionKey, { includeSkipped = true, state } = {}) {
  const sec = sectionOf(sectionKey)
  if (!sec) return []
  return sec.fields
    .filter((f) => !f.done(snapshot) && (includeSkipped || !(state && isSkipped(state, skipKey(sec.key, f.key)))))
    .map(({ key, label, kind, placeholder }) => ({ key, label, kind, placeholder }))
}

/**
 * Checks what was typed for the given fields. `values` is { fieldKey: string }. Only the shown fields are checked, so a field that is already done
 * can never block the form. `saved` holds the answers the account already has ({ fieldKey: value }), for rules that compare two fields.
 * Returns `{ ok, errors, clean }`: `clean` holds trimmed/normalized values for `planSave`.
 */
export function validateSection(sectionKey, values, fieldKeys, saved) {
  const sec = sectionOf(sectionKey)
  const errors = {}
  const clean = {}
  if (!sec) return { ok: false, errors: { _: 'Unknown section' }, clean }
  const v = values ?? {}
  for (const f of sec.fields) {
    if (!fieldKeys.includes(f.key)) continue
    const raw = typeof v[f.key] === 'string' ? v[f.key] : v[f.key] == null ? '' : String(v[f.key])
    const msg = f.check(raw.trim(), { ...(saved ?? {}), ...v }, fieldKeys)
    if (msg) errors[f.key] = msg
    else clean[f.key] = raw.trim()
  }
  return { ok: Object.keys(errors).length === 0 && Object.keys(clean).length > 0, errors, clean }
}

/**
 * The writes that save validated values. Platforms run them against their own data layer:
 *   { table, op: 'upsert'|'insert', row, onConflict? }          a row in a table
 *   { auth: 'display_name', value }                              the sign-in account's display name (and `profiles.display_name`)
 * `ctx`: { settings (current user_settings), today ('YYYY-MM-DD' in the person's timezone) }.
 * Only the answered fields are written, so saving one never overwrites another.
 */
export function planSave(sectionKey, clean, { settings, today }) {
  const ops = []
  const c = clean ?? {}
  if (sectionKey === 'profile' && c.display_name) ops.push({ auth: 'display_name', value: c.display_name })
  if (sectionKey === 'finance' && c.monthly_budget) ops.push({ table: 'user_settings', op: 'upsert', row: { monthly_budget_paise: parseMoney(c.monthly_budget) }, onConflict: 'user_id' })
  if (sectionKey === 'fitness' && c.weight_kg) ops.push({ table: 'health_logs', op: 'upsert', row: { log_date: today, weight_kg: Math.round(Number(c.weight_kg) * 10) / 10 }, onConflict: 'user_id,log_date' })
  if (sectionKey === 'career' && c.career_goal) ops.push({ table: 'goals', op: 'insert', row: { title: c.career_goal, category: 'Career', status: 'active' } })
  if (sectionKey === 'routine' && (c.wake || c.bedtime)) {
    const prefs = { ...(settings?.habit_prefs ?? {}) }
    prefs.routine = { ...(prefs.routine ?? {}), ...(c.wake ? { wake: c.wake } : {}), ...(c.bedtime ? { bedtime: c.bedtime } : {}) }
    // With both times known, the sleep goal follows from them (the same rule the guided setup uses), unless one was already chosen.
    const { wake, bedtime } = prefs.routine
    if (isTime(wake) && isTime(bedtime) && prefs.sleep_goal_minutes == null) {
      const mins = (timeToMinutes(wake) - timeToMinutes(bedtime) + 1440) % 1440
      if (mins >= 240 && mins <= 720) prefs.sleep_goal_minutes = mins
    }
    ops.push({ table: 'user_settings', op: 'upsert', row: { habit_prefs: prefs }, onConflict: 'user_id' })
  }
  return ops
}

// --------------------------------------------------------------------------------------------------------------------------- banners
/**
 * The banner(s) that ask for missing information.
 *   one section open   a missing-information banner naming the exact fields, which opens that section's form
 *   several open       ONE profile-completion banner ("3 steps left") that opens the checklist, so setup never stacks banners
 * Nothing is offered while the guided setup is open, or for a brand-new account (the guided setup is about to ask the same things).
 * @param {Pick<ReturnType<typeof completionOf>, 'open' | 'percent'>} completion
 * @param {{ onboardingStatus?: string | null, accountAgeMs?: number }} [ctx]
 */
export function setupBanners(completion, { onboardingStatus, accountAgeMs = Infinity } = {}) {
  if (onboardingStatus === 'in_progress' || accountAgeMs < DAY_MS) return []
  const open = completion.open
  if (!open.length) return []
  if (open.length === 1) {
    const sec = open[0]
    const names = sec.ask.map((f) => f.label.replace(/ \(.*\)$/, '').toLowerCase())
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    const meta = SETUP_SECTIONS.find((s) => s.key === sec.key)
    return [
      {
        key: `setup:${sec.key}`,
        kind: 'missing_info',
        source: 'missing-info',
        title: meta.title,
        body: `${meta.blurb} Missing: ${list}.`,
        icon: sec.icon,
        priority: sec.priority + 10,
        primary: { label: 'Add now', action: { type: 'modal', modal: 'missing-info', section: sec.key } },
        secondary: { label: 'Don’t ask again', action: { type: 'skip', section: sec.key } },
      },
    ]
  }
  const left = open.length
  return [
    {
      key: 'setup:checklist',
      kind: 'profile_completion',
      source: 'missing-info',
      title: `Finish setting up LifeTrack · ${completion.percent}% done`,
      body: `${left} quick ${left === 1 ? 'step' : 'steps'} left: ${open.map((s) => s.label.toLowerCase()).join(', ')}.`,
      icon: KIND_ICON.profile_completion,
      primary: { label: 'See what’s left', action: { type: 'modal', modal: 'setup-checklist' } },
      secondary: { label: 'Not now', action: { type: 'dismiss' } },
    },
  ]
}
