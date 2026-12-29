import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DAY_MS, EMPTY_STATE, normalizeBanner, selectBanners, setSkipped } from '../src/banners'
import { announcementBanner, announcementBanners, audienceMatches, signalBanners } from '../src/bannerSources'
import { SETUP_SECTIONS, completionOf, formFields, planSave, setupBanners, skipKey, validateSection } from '../src/setupCompletion'
import { baselineVersion, pendingRelease, releaseNotes } from '../src/whatsNew'
import { createOverlayCoordinator } from '../src/overlays'
import { createBannerStore, sameState } from '../src/bannerStore'
import { dismissBanner, isDismissed, normalizeBannerState, resetDismissals } from '../src/banners'

const NOW = Date.parse('2026-12-15T10:00:00Z')
const TODAY = '2026-12-15'
const FULL = {
  displayName: 'Priya',
  settings: { monthly_budget_paise: 3_000_000, habit_prefs: { routine: { wake: '06:30', bedtime: '22:30' } } },
  goals: [{ id: 'g1', category: 'Career', status: 'completed' }],
  healthLogs: [{ log_date: '2026-12-01', weight_kg: 70 }],
}
const FULL_BUT_BUDGET = { ...FULL, settings: { ...FULL.settings, monthly_budget_paise: 0 } }
const EMPTYSNAP = { displayName: '', settings: { monthly_budget_paise: 0, habit_prefs: {} }, goals: [], healthLogs: [{ log_date: TODAY, weight_kg: null }] }

// Dismissals that ended a while ago are thrown away by today's date: without this, the tests fail once NOW is two weeks old.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }) })
afterEach(() => { vi.useRealTimers() })

describe('missing information: detection', () => {
  it('a complete account has nothing missing and no banner', () => {
    const c = completionOf(FULL, EMPTY_STATE)
    expect(c.complete).toBe(true)
    expect(c.percent).toBe(100)
    expect(c.open).toEqual([])
    expect(setupBanners(c)).toEqual([])
  })
  it('finds exactly the missing fields of each section', () => {
    const c = completionOf(EMPTYSNAP, EMPTY_STATE)
    const missing = Object.fromEntries(c.sections.map((s) => [s.key, s.ask.map((f) => f.key)]))
    expect(missing).toEqual({ profile: ['display_name'], routine: ['wake', 'bedtime'], finance: ['monthly_budget'], fitness: ['weight_kg'], career: ['career_goal'] })
    expect(c.percent).toBe(0)
    expect(c.open[0].key).toBe('profile') // highest priority first
  })
  it('a field is only missing in its own section: filling the budget leaves the rest as they were', () => {
    const c = completionOf({ ...EMPTYSNAP, settings: { monthly_budget_paise: 100, habit_prefs: {} } }, EMPTY_STATE)
    expect(c.sections.find((s) => s.key === 'finance').complete).toBe(true)
    expect(c.sections.find((s) => s.key === 'fitness').complete).toBe(false)
    expect(c.percent).toBe(Math.round((1 / 6) * 100))
  })
  it('a half-filled routine asks only for the missing half', () => {
    const c = completionOf({ ...FULL, settings: { ...FULL.settings, habit_prefs: { routine: { wake: '07:00' } } } }, EMPTY_STATE)
    expect(c.sections.find((s) => s.key === 'routine').ask.map((f) => f.key)).toEqual(['bedtime'])
  })
  it('an archived or completed career goal still counts as having one', () => {
    expect(completionOf({ ...EMPTYSNAP, goals: [{ category: 'Career', status: 'archived' }] }, EMPTY_STATE).sections.find((s) => s.key === 'career').complete).toBe(true)
    expect(completionOf({ ...EMPTYSNAP, goals: [{ category: 'Fitness', status: 'active' }] }, EMPTY_STATE).sections.find((s) => s.key === 'career').complete).toBe(false)
  })
})

describe('missing information: locked modules', () => {
  it('leaves out a section whose data is behind a locked module, instead of guessing it is missing', () => {
    const c = completionOf(EMPTYSNAP, EMPTY_STATE, { closed: ['health'] })
    expect(c.sections.map((s) => s.key)).not.toContain('fitness')
    expect(c.open.map((s) => s.key)).not.toContain('fitness')
    expect(completionOf(EMPTYSNAP, EMPTY_STATE, { closed: [] }).sections.map((s) => s.key)).toContain('fitness')
    expect(completionOf({ ...FULL, healthLogs: [] }, EMPTY_STATE, { closed: ['health'] }).complete).toBe(true)
  })
})

describe('missing information: skipped fields are never offered again', () => {
  it('a skipped field leaves the banner list but still counts as not done', () => {
    const state = setSkipped(EMPTY_STATE, [skipKey('finance', 'monthly_budget')], true, NOW)
    const c = completionOf({ ...FULL, settings: { ...FULL.settings, monthly_budget_paise: 0 } }, state)
    const fin = c.sections.find((s) => s.key === 'finance')
    expect(fin.ask).toEqual([])
    expect(fin.skippedCount).toBe(1)
    expect(fin.complete).toBe(false)
    expect(c.percent).toBeLessThan(100)
    expect(setupBanners(c)).toEqual([])
  })
  it('restoring it (the checklist) makes the banner come back', () => {
    const snap = { ...FULL, settings: { ...FULL.settings, monthly_budget_paise: 0 } }
    const skipped = setSkipped(EMPTY_STATE, [skipKey('finance', 'monthly_budget')], true, NOW)
    const restored = setSkipped(skipped, [skipKey('finance', 'monthly_budget')], false, NOW + 1)
    expect(setupBanners(completionOf(snap, restored))).toHaveLength(1)
  })
  it('the form can still offer a skipped field when the person opens it from the checklist', () => {
    const snap = { ...FULL, settings: { ...FULL.settings, monthly_budget_paise: 0 } }
    const state = setSkipped(EMPTY_STATE, [skipKey('finance', 'monthly_budget')], true, NOW)
    expect(formFields(snap, 'finance', { state }).map((f) => f.key)).toEqual(['monthly_budget'])
    expect(formFields(snap, 'finance', { state, includeSkipped: false })).toEqual([])
  })
})

describe('missing information: banners', () => {
  it('one open section → a banner that names the exact fields and opens that form', () => {
    const [bn] = setupBanners(completionOf({ ...FULL, settings: { ...FULL.settings, habit_prefs: { routine: { wake: '07:00' } } } }, EMPTY_STATE))
    expect(bn.kind).toBe('missing_info')
    expect(bn.body).toContain('bedtime')
    expect(bn.body.split('Missing:')[1]).not.toContain('wake')
    expect(bn.primary.action).toEqual({ type: 'modal', modal: 'missing-info', section: 'routine' })
    expect(bn.secondary.action).toEqual({ type: 'skip', section: 'routine' })
    expect(normalizeBanner(bn)).toBeTruthy()
  })
  it('several open sections → ONE checklist banner, never a stack', () => {
    const banners = setupBanners(completionOf(EMPTYSNAP, EMPTY_STATE))
    expect(banners).toHaveLength(1)
    expect(banners[0].kind).toBe('profile_completion')
    expect(banners[0].primary.action).toEqual({ type: 'modal', modal: 'setup-checklist' })
    expect(banners[0].title).toContain('0%')
  })
  it('stays quiet during the guided setup and for a brand-new account', () => {
    const c = completionOf(EMPTYSNAP, EMPTY_STATE)
    expect(setupBanners(c, { onboardingStatus: 'in_progress' })).toEqual([])
    expect(setupBanners(c, { accountAgeMs: 3_600_000 })).toEqual([])
    expect(setupBanners(c, { onboardingStatus: 'later', accountAgeMs: 2 * DAY_MS })).toHaveLength(1)
  })
  it('selectBanners shows it; a dismissal hides a section banner for three days and the checklist banner for a week', () => {
    const one = setupBanners(completionOf(FULL_BUT_BUDGET, EMPTY_STATE))[0]
    const shown = selectBanners([one], { nowMs: NOW }).visible
    expect(shown).toHaveLength(1)
    const state = dismissBanner(EMPTY_STATE, shown[0], NOW)
    expect(selectBanners([one], { nowMs: NOW + DAY_MS, state }).visible).toHaveLength(0)
    expect(selectBanners([one], { nowMs: NOW + 4 * DAY_MS, state }).visible).toHaveLength(1)
    const list = setupBanners(completionOf(EMPTYSNAP, EMPTY_STATE))[0]
    const st2 = dismissBanner(EMPTY_STATE, normalizeBanner(list), NOW)
    expect(selectBanners([list], { nowMs: NOW + 4 * DAY_MS, state: st2 }).visible).toHaveLength(0)
    expect(selectBanners([list], { nowMs: NOW + 8 * DAY_MS, state: st2 }).visible).toHaveLength(1)
  })
})

describe('missing information: validating the form', () => {
  const v = (section, values, fields) => validateSection(section, values, fields)
  it('checks each field and reports an error per field', () => {
    expect(v('finance', { monthly_budget: '' }, ['monthly_budget']).errors.monthly_budget).toBeTruthy()
    expect(v('finance', { monthly_budget: 'abc' }, ['monthly_budget']).errors.monthly_budget).toMatch(/amount/)
    expect(v('finance', { monthly_budget: '0' }, ['monthly_budget']).errors.monthly_budget).toMatch(/more than zero/)
    expect(v('finance', { monthly_budget: '30,000' }, ['monthly_budget'])).toMatchObject({ ok: true, clean: { monthly_budget: '30,000' } })
    expect(v('fitness', { weight_kg: '5' }, ['weight_kg']).errors.weight_kg).toMatch(/between/)
    expect(v('fitness', { weight_kg: '68.5' }, ['weight_kg']).ok).toBe(true)
    expect(v('career', { career_goal: '  ' }, ['career_goal']).errors.career_goal).toBeTruthy()
    expect(v('career', { career_goal: 'x'.repeat(121) }, ['career_goal']).errors.career_goal).toMatch(/120/)
    expect(v('profile', { display_name: 'x'.repeat(81) }, ['display_name']).ok).toBe(false)
    expect(v('nope', {}, []).ok).toBe(false)
  })
  it('bedtime may not equal the wake-up time, and both are needed when both are asked', () => {
    expect(v('routine', { wake: '07:00', bedtime: '07:00' }, ['wake', 'bedtime']).errors.bedtime).toMatch(/same/)
    expect(v('routine', { wake: '', bedtime: '23:00' }, ['wake', 'bedtime']).errors.wake).toBeTruthy()
    expect(v('routine', { wake: '07:00', bedtime: '23:00' }, ['wake', 'bedtime']).ok).toBe(true)
  })
  it('only the fields shown are checked, so a field that is already done can never block the form', () => {
    expect(v('routine', { bedtime: '23:00' }, ['bedtime']).ok).toBe(true)
  })
  it('trims what it returns', () => {
    expect(v('profile', { display_name: '  Priya  ' }, ['display_name']).clean.display_name).toBe('Priya')
  })
})

describe('missing information: the writes', () => {
  const ctx = { settings: { habit_prefs: { other: 1 } }, today: TODAY }
  it('turns each section into the right write', () => {
    expect(planSave('profile', { display_name: 'Priya' }, ctx)).toEqual([{ auth: 'display_name', value: 'Priya' }])
    expect(planSave('finance', { monthly_budget: '30,000' }, ctx)).toEqual([{ table: 'user_settings', op: 'upsert', row: { monthly_budget_paise: 3_000_000 }, onConflict: 'user_id' }])
    expect(planSave('fitness', { weight_kg: '68.46' }, ctx)).toEqual([{ table: 'health_logs', op: 'upsert', row: { log_date: TODAY, weight_kg: 68.5 }, onConflict: 'user_id,log_date' }])
    expect(planSave('career', { career_goal: 'Lead a team' }, ctx)).toEqual([{ table: 'goals', op: 'insert', row: { title: 'Lead a team', category: 'Career', status: 'active' } }])
  })
  it('routine keeps the other habit preferences, and derives the sleep goal', () => {
    const [op] = planSave('routine', { wake: '06:30', bedtime: '22:30' }, ctx)
    expect(op.row.habit_prefs).toEqual({ other: 1, routine: { wake: '06:30', bedtime: '22:30' }, sleep_goal_minutes: 480 })
  })
  it('routine does not overwrite a sleep goal the person already chose, nor the half it was not asked for', () => {
    const [op] = planSave('routine', { bedtime: '23:00' }, { today: TODAY, settings: { habit_prefs: { sleep_goal_minutes: 420, routine: { wake: '07:00' } } } })
    expect(op.row.habit_prefs).toEqual({ sleep_goal_minutes: 420, routine: { wake: '07:00', bedtime: '23:00' } })
  })
  it('writes nothing for answers it did not get', () => {
    for (const s of SETUP_SECTIONS) expect(planSave(s.key, {}, ctx)).toEqual([])
  })
  it('after saving, the same snapshot is complete and the banner is gone', () => {
    const after = { ...EMPTYSNAP, settings: { ...EMPTYSNAP.settings, monthly_budget_paise: 3_000_000 } }
    expect(completionOf(after, EMPTY_STATE).sections.find((s) => s.key === 'finance').complete).toBe(true)
    const left = setupBanners(completionOf({ ...FULL, settings: { ...FULL.settings, monthly_budget_paise: 3_000_000 } }, EMPTY_STATE))
    expect(left).toEqual([])
  })
})

describe('announcements', () => {
  const row = (o = {}) => ({ key: 'dec-sale', kind: 'offer', title: 'Year-end offer', body: 'x', enabled: true, ...o })
  const ctx = { platform: 'web', accountAgeMs: 10 * DAY_MS, appVersion: '2.9.17', userId: 'u1', onboardingDone: true }
  it('turns a row into a prefixed banner candidate that passes validation', () => {
    const c = announcementBanner(row({ cta_primary: { label: 'See it', action: { type: 'route', to: '/finance' } } }), ctx)
    expect(c.key).toBe('ann:dec-sale')
    expect(normalizeBanner(c)).toMatchObject({ kind: 'offer', source: 'announcement', primary: { label: 'See it' } })
  })
  it('ignores disabled rows and kinds an announcement may not be', () => {
    expect(announcementBanner(row({ enabled: false }), ctx)).toBeNull()
    expect(announcementBanner(row({ kind: 'missing_info' }), ctx)).toBeNull()
    expect(announcementBanner(null, ctx)).toBeNull()
  })
  it('targets by platform, account age, version and onboarding', () => {
    expect(audienceMatches({ platforms: ['mobile'] }, ctx)).toBe(false)
    expect(audienceMatches({ platforms: ['web', 'mobile'] }, ctx)).toBe(true)
    expect(audienceMatches({ min_account_age_days: 30 }, ctx)).toBe(false)
    expect(audienceMatches({ max_account_age_days: 30, min_account_age_days: 5 }, ctx)).toBe(true)
    expect(audienceMatches({ max_account_age_days: 3 }, ctx)).toBe(false)
    expect(audienceMatches({ min_version: '3.0.0' }, ctx)).toBe(false)
    expect(audienceMatches({ max_version: '2.9.0' }, ctx)).toBe(false)
    expect(audienceMatches({ min_version: '2.9.0', max_version: '2.9.17' }, ctx)).toBe(true)
    expect(audienceMatches({ onboarding_done: false }, ctx)).toBe(false)
  })
  it('an empty, missing or malformed audience means everyone', () => {
    for (const a of [null, undefined, {}, [], 'x', { platforms: 'web', min_account_age_days: 'lots', rollout_percent: 'half' }]) expect(audienceMatches(a, ctx)).toBe(true)
  })
  it('a rollout is stable per person and grows without dropping anyone', () => {
    const people = Array.from({ length: 400 }, (_, i) => ({ ...ctx, userId: `user-${i}` }))
    const at = (p) => people.filter((c) => audienceMatches({ rollout_percent: p }, c, 'k')).map((c) => c.userId)
    const [a10, a50, a100] = [at(10), at(50), at(100)]
    expect(a10.length).toBeGreaterThan(10)
    expect(a10.length).toBeLessThan(80)
    expect(a50.length).toBeGreaterThan(150)
    expect(a50.length).toBeLessThan(250)
    expect(a100).toHaveLength(400)
    expect(a10.every((u) => a50.includes(u))).toBe(true)
    expect(at(0)).toHaveLength(0)
    expect(audienceMatches({ rollout_percent: 50 }, { ...ctx, userId: null }, 'k')).toBe(false)
  })
  it('targeted rows are filtered out of the list', () => {
    const list = announcementBanners([row(), row({ key: 'mobile-only', audience: { platforms: ['mobile'] } })], ctx)
    expect(list.map((c) => c.key)).toEqual(['ann:dec-sale'])
  })
  it('end to end: an expired announcement disappears, a live one shows, a dismissed one stays gone', () => {
    const live = row({ ends_at: new Date(NOW + DAY_MS).toISOString() })
    const cands = announcementBanners([live], ctx)
    expect(selectBanners(cands, { nowMs: NOW }).visible).toHaveLength(1)
    expect(selectBanners(cands, { nowMs: NOW + 2 * DAY_MS }).visible).toHaveLength(0)
    const state = dismissBanner(EMPTY_STATE, normalizeBanner(cands[0]), NOW)
    expect(selectBanners(cands, { nowMs: NOW + 1000, state }).visible).toHaveLength(0)
  })
})

describe('signals from the person’s own data', () => {
  const task = (o) => ({ id: 't1', title: 'File taxes', status: 'pending', priority: 'high', due_date: TODAY, ...o })
  const note = (o) => ({ id: 'n1', title: 'Pay rent', body: 'Due now', priority: 'urgent', link: '/finance', read_at: null, created_at: new Date(NOW - 3_600_000).toISOString(), ...o })
  const run = (data) => signalBanners(data, { today: TODAY, nowMs: NOW })
  it('nothing to say, nothing shown', () => expect(run({})).toEqual([]))
  it('an unread urgent notification becomes a reminder banner that links to its page', () => {
    const [b] = run({ notifications: [note()] })
    expect(b).toMatchObject({ kind: 'reminder', title: 'Pay rent', priority: 85, primary: { action: { type: 'route', to: '/finance' } } })
  })
  it('ignores read, snoozed, dismissed, ordinary and stale notifications; an unsafe link falls back', () => {
    const later = new Date(NOW + 3_600_000).toISOString()
    expect(run({ notifications: [note({ read_at: later })] })).toEqual([])
    expect(run({ notifications: [note({ snoozed_until: later })] })).toEqual([])
    expect(run({ notifications: [note({ dismissed_at: later })] })).toEqual([])
    expect(run({ notifications: [note({ priority: 'normal' })] })).toEqual([])
    expect(run({ notifications: [note({ created_at: new Date(NOW - 2 * DAY_MS).toISOString() })] })).toEqual([])
    expect(run({ notifications: [note({ link: 'https://evil.example' })] })[0].primary.action.to).toBe('/notifications')
  })
  describe('the digest of overdue tasks', () => {
    const digest = (o) => note({ dedupe_key: `src:tasks-overdue:${TODAY}`, title: '9 overdue tasks', body: 'as it was this morning', priority: 'high', link: '/planner', ...o })
    const late = (title, due_date, o) => task({ id: `${title}${due_date}`, title, due_date, priority: 'medium', ...o })
    const web = (data) => signalBanners(data, { today: TODAY, nowMs: NOW, recovery: '/recovery', bell: true })
    const reviews = ['2026-12-12', '2026-12-10', '2026-12-11'].map((d) => late(`Daily review: ${d}`, d))
    it('names a task that comes back every day once, and leads to new times', () => {
      const [b] = web({ notifications: [digest()], tasks: reviews })
      expect(b).toMatchObject({ title: '3 overdue tasks', body: 'Daily review, 3 times since 10 Dec', icon: 'clock', secondary: null })
      expect(b.primary).toEqual({ label: 'Plan them', action: { type: 'route', to: '/recovery' } })
    })
    it('names the first two kinds, oldest first, and counts the rest', () => {
      const tasks = [late('Call bank', '2026-12-14'), late('Pay rent', '2026-12-01'), ...reviews, late('Book flights', '2026-12-13')]
      expect(web({ notifications: [digest()], tasks })[0].body).toBe('Pay rent · Daily review ×3 · +2 more')
    })
    it('counts the tasks as they are now, and one is named as it is', () => {
      const tasks = [late('Pay rent', '2026-12-14'), late('Old', '2026-12-13', { status: 'done' }), late('Today', TODAY)]
      expect(web({ notifications: [digest()], tasks })[0]).toMatchObject({ title: '1 overdue task', body: 'Pay rent' })
    })
    it('without the tasks (not loaded, locked) the notification speaks for itself', () => {
      expect(web({ notifications: [digest()] })[0]).toMatchObject({ title: '9 overdue tasks', body: 'as it was this morning' })
    })
    it('stays away from the pages that show these tasks themselves', () => {
      const shown = (path) => selectBanners(web({ notifications: [digest()], tasks: reviews }), { nowMs: NOW, path }).visible.length
      expect([shown('/'), shown('/finance'), shown('/planner'), shown('/recovery')]).toEqual([1, 1, 0, 0])
    })
    it('an app without Smart Recovery opens the Planner, and one without a bell offers all notifications', () => {
      const [b] = run({ notifications: [digest()], tasks: reviews })
      expect(b.primary).toEqual({ label: 'Open', action: { type: 'route', to: '/planner' } })
      expect(b.secondary.label).toBe('All notifications')
    })
  })
  it('high-priority tasks due today: one banner counting them; tomorrow only when none is due today', () => {
    const [b] = run({ tasks: [task(), task({ id: 't2', title: 'Book flights' }), task({ id: 't3', priority: 'low' }), task({ id: 't4', status: 'done' })] })
    expect(b).toMatchObject({ kind: 'deadline', title: '2 high-priority tasks due today' })
    expect(b.key).toBe(`deadline:tasks:${TODAY}:today`)
    expect(run({ tasks: [task({ due_date: '2026-12-16' })] })[0].title).toBe('1 high-priority task due tomorrow')
    expect(run({ tasks: [task({ due_date: '2026-12-17' })] })).toEqual([])
    expect(run({ tasks: [task({ due_date: '2026-12-14' })] })).toEqual([])
  })
  it('a goal due within a week and not done raises a deadline banner; a nearly-complete one does not', () => {
    const g = { id: 'g1', title: 'Pass exam', status: 'active', due_date: '2026-12-17', manual_progress: 40 }
    expect(run({ goals: [g] })[0]).toMatchObject({ kind: 'deadline', title: '“Pass exam” is due in 2 days', body: '40% complete.' })
    expect(run({ goals: [{ ...g, manual_progress: 100 }] })).toEqual([])
    expect(run({ goals: [{ ...g, due_date: '2026-12-30' }] })).toEqual([])
    expect(run({ goals: [{ ...g, status: 'archived' }] })).toEqual([])
  })
  it('a goal far behind its own timeline, or overdue, raises a progress warning', () => {
    const behind = { id: 'g2', title: 'Run 10k', status: 'active', start_date: '2026-10-01', due_date: '2027-01-10', manual_progress: 10 }
    const [w] = run({ goals: [behind] })
    expect(w).toMatchObject({ kind: 'goal_warning', title: '“Run 10k” is falling behind' })
    expect(w.body).toMatch(/\d+% of the time has passed and it is 10% complete/)
    expect(run({ goals: [{ ...behind, manual_progress: 70 }] })).toEqual([])
    expect(run({ goals: [{ ...behind, start_date: '2026-12-01' }] })).toEqual([]) // too short a span to judge
    const overdue = { id: 'g3', title: 'Old goal', status: 'active', due_date: '2026-12-01', manual_progress: 20 }
    expect(run({ goals: [overdue] })[0]).toMatchObject({ kind: 'goal_warning', title: '“Old goal” is overdue' })
  })
  it('reports only the worst goal', () => {
    const goals = [1, 2, 3].map((i) => ({ id: `g${i}`, title: `Goal ${i}`, status: 'active', due_date: `2026-11-0${i}`, manual_progress: 0 }))
    expect(run({ goals }).filter((b) => b.kind === 'goal_warning')).toHaveLength(1)
    expect(run({ goals }).find((b) => b.kind === 'goal_warning').title).toContain('Goal 1')
  })
  it('every signal is a valid banner', () => {
    const all = run({ notifications: [note()], tasks: [task()], goals: [{ id: 'g', title: 'G', status: 'active', due_date: '2026-12-16', manual_progress: 0 }] })
    expect(all.length).toBeGreaterThanOrEqual(3)
    for (const c of all) expect(normalizeBanner(c)).toBeTruthy()
  })
})

describe('what’s new', () => {
  const entries = [
    { version: '2.9.18', title: 'B', highlights: [{ title: 'one', body: 'x', to: '/goals' }, { title: 'two', body: 'y', to: '//evil' }] },
    { version: '2.9.10', title: 'A', highlights: [] },
    { version: 'bad', title: 'C', highlights: [] },
    { version: '3.0.0', title: 'D', highlights: [], platforms: ['mobile'] },
  ]
  const ctx = { appVersion: '2.9.18', platform: 'web', accountAgeMs: 30 * DAY_MS }
  it('sorts newest first, drops malformed entries and unsafe links', () => {
    const r = releaseNotes(entries)
    expect(r.map((e) => e.version)).toEqual(['3.0.0', '2.9.18', '2.9.10'])
    expect(r[1].highlights.map((h) => h.to)).toEqual(['/goals', null])
  })
  it('offers the newest unseen entry that this version contains, once', () => {
    expect(pendingRelease({ whatsnew: '' }, ctx, entries).version).toBe('2.9.18')
    expect(pendingRelease({ whatsnew: '2.9.18' }, ctx, entries)).toBeNull()
    expect(pendingRelease({ whatsnew: '2.9.10' }, ctx, entries).version).toBe('2.9.18')
  })
  it('does not announce a version the app does not contain yet, or another platform’s', () => {
    expect(pendingRelease({ whatsnew: '' }, { ...ctx, appVersion: '2.9.12' }, entries).version).toBe('2.9.10')
    expect(pendingRelease({ whatsnew: '2.9.18' }, { ...ctx, appVersion: '3.0.1' }, entries)).toBeNull()
    expect(pendingRelease({ whatsnew: '2.9.18' }, { ...ctx, appVersion: '3.0.1', platform: 'mobile' }, entries).version).toBe('3.0.0')
  })
  it('stays quiet for a new account and during the guided setup', () => {
    expect(pendingRelease({ whatsnew: '' }, { ...ctx, accountAgeMs: 1000 }, entries)).toBeNull()
    expect(pendingRelease({ whatsnew: '' }, { ...ctx, onboardingStatus: 'in_progress' }, entries)).toBeNull()
    expect(pendingRelease({ whatsnew: '' }, { platform: 'web' }, entries)).toBeNull()
  })
  it('the shipped catalogue is valid', () => {
    expect(releaseNotes().length).toBeGreaterThan(0)
    expect(baselineVersion('2.9.18')).toBe('2.9.18')
    expect(baselineVersion('dev')).toBe('')
  })
})

describe('one dialog at a time', () => {
  it('grants the first request and queues the rest by priority', () => {
    const o = createOverlayCoordinator()
    expect(o.request('a', { priority: 1 })).toBe(true)
    expect(o.request('b', { priority: 1 })).toBe(false)
    expect(o.request('c', { priority: 5 })).toBe(false)
    expect(o.current()).toBe('a')
    expect(o.queue()).toEqual(['c', 'b'])
    o.release('a')
    expect(o.current()).toBe('c')
    o.release('c')
    expect(o.current()).toBe('b')
    o.release('b')
    expect(o.current()).toBeNull()
  })
  it('a dialog the person opened takes the slot from a passive one, which waits and returns', () => {
    const o = createOverlayCoordinator()
    o.request('whats-new', { passive: true })
    expect(o.request('missing-info', { priority: 1 })).toBe(true)
    expect(o.current()).toBe('missing-info')
    expect(o.queue()).toEqual(['whats-new'])
    o.release('missing-info')
    expect(o.current()).toBe('whats-new')
  })
  it('a passive one never jumps ahead of an active person-opened dialog or a waiting one', () => {
    const o = createOverlayCoordinator()
    o.request('a')
    expect(o.request('p', { passive: true, priority: 99 })).toBe(false)
    o.request('b', { priority: 0 })
    expect(o.queue()).toEqual(['b', 'p'])
  })
  it('requesting twice is harmless, releasing a waiting request drops it, and listeners hear changes', () => {
    const o = createOverlayCoordinator()
    const fn = vi.fn()
    const off = o.subscribe(fn)
    o.request('a')
    o.request('a')
    o.request('b')
    expect(o.queue()).toEqual(['b'])
    o.release('b')
    expect(o.queue()).toEqual([])
    o.release('nobody')
    expect(fn).toHaveBeenCalledTimes(3)
    off()
    o.release('a')
    expect(fn).toHaveBeenCalledTimes(3)
  })
})

describe('the banner state store', () => {
  const mk = (over = {}) => {
    const saved = { local: [], remote: [] }
    const store = createBannerStore({ saveLocal: (s) => saved.local.push(s), saveRemote: async (s) => void saved.remote.push(s), debounceMs: 10, now: () => NOW, ...over })
    return { store, saved }
  }
  const dismiss = (key) => (s, now) => dismissBanner(s, normalizeBanner({ key, kind: 'promo', title: 't' }), now)
  it('keeps the change on this device at once and sends it to the account after a moment', async () => {
    const { store, saved } = mk()
    store.start({})
    store.update(dismiss('a'))
    expect(saved.local).toHaveLength(1)
    expect(saved.remote).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 40))
    expect(saved.remote).toHaveLength(1)
    expect(Object.keys(saved.remote[0].dismissed)).toEqual(['a'])
  })
  it('merges what another device wrote, and does not echo it back', async () => {
    const { store, saved } = mk()
    store.start({})
    const theirs = dismissBanner(EMPTY_STATE, normalizeBanner({ key: 'other', kind: 'promo', title: 't' }), NOW)
    store.receiveRemote(theirs)
    expect(Object.keys(store.get().dismissed)).toEqual(['other'])
    await new Promise((r) => setTimeout(r, 40))
    expect(saved.remote).toHaveLength(0)
  })
  it('sends back what this device knows and the account lacks', async () => {
    const { store, saved } = mk()
    store.start(dismissBanner(EMPTY_STATE, normalizeBanner({ key: 'mine', kind: 'promo', title: 't' }), NOW))
    store.receiveRemote({})
    await new Promise((r) => setTimeout(r, 40))
    expect(saved.remote).toHaveLength(1)
    expect(Object.keys(saved.remote[0].dismissed)).toEqual(['mine'])
  })
  it('two stores exchanging copies converge on the same state', async () => {
    const a = mk().store
    const b = mk().store
    a.start({})
    b.start({})
    a.update(dismiss('x'))
    b.update(dismiss('y'))
    a.receiveRemote(b.get())
    b.receiveRemote(a.get())
    expect(sameState(a.get(), b.get())).toBe(true)
    expect(Object.keys(a.get().dismissed).sort()).toEqual(['x', 'y'])
  })
  it('keeps working when the account write fails (offline, or the column does not exist yet)', async () => {
    const { store, saved } = mk({ saveRemote: async () => Promise.reject(new Error('column "banner_state" does not exist')) })
    store.start({})
    store.update(dismiss('a'))
    await new Promise((r) => setTimeout(r, 40))
    expect(saved.local.length).toBeGreaterThan(0)
    expect(store.get().dismissed.a).toBeTruthy()
    store.update(dismiss('b')) // still accepts changes
    expect(Object.keys(store.get().dismissed).sort()).toEqual(['a', 'b'])
  })
  it('ignores updates before start and after stop, and forgets everything on stop', () => {
    const { store } = mk()
    store.update(dismiss('a'))
    expect(store.get().dismissed).toEqual({})
    store.start({})
    store.update(dismiss('a'))
    store.stop()
    expect(store.get()).toEqual(normalizeBannerState({}))
    store.update(dismiss('b'))
    store.receiveRemote(dismissBanner(EMPTY_STATE, normalizeBanner({ key: 'z', kind: 'promo', title: 't' }), NOW))
    expect(store.get().dismissed).toEqual({})
  })
  it('remembers what was shown this session, and a restart forgets it', () => {
    const { store } = mk()
    store.start({})
    store.markShown(['a', 'b'])
    expect([...store.session().shown]).toEqual(['a', 'b'])
    store.start({})
    expect(store.session().shown.size).toBe(0)
  })
  it('flush writes at once', async () => {
    const { store, saved } = mk({ debounceMs: 60_000 })
    store.start({})
    store.update(dismiss('a'))
    await store.flush()
    expect(saved.remote).toHaveLength(1)
  })
})

describe('regressions: dismissals, goal progress, syncing and the routine form', () => {
  const later = (hours) => NOW + hours * 3_600_000

  it('an update or reminder announcement with no dismiss_days stays dismissed for good', () => {
    for (const kind of ['update', 'reminder']) {
      const [c] = announcementBanners([{ key: 'x', kind, title: 'News', dismiss_days: null, audience: {} }], { platform: 'web' })
      const state = dismissBanner(EMPTY_STATE, normalizeBanner(c), NOW)
      expect(selectBanners([c], { nowMs: later(24 * 30), state }).visible).toEqual([])
    }
  })

  it('dismissing "due tomorrow" does not hide "due today"', () => {
    const tasks = [{ id: 't', title: 'File tax', status: 'pending', priority: 'high', due_date: '2026-12-16' }]
    const [eve] = signalBanners({ tasks }, { today: TODAY, nowMs: later(10) })
    const state = dismissBanner(EMPTY_STATE, normalizeBanner(eve), later(10))
    const morning = signalBanners({ tasks }, { today: '2026-12-16', nowMs: later(22) })
    expect(selectBanners(morning, { nowMs: later(22), state }).visible.map((b) => b.title)).toEqual(['1 high-priority task due today'])
  })

  it('says nothing about goals while milestones or study sessions are unknown', () => {
    const goals = [{ id: 'g', title: 'Ship', status: 'active', start_date: '2026-10-01', due_date: '2026-12-20' }]
    const run = (data) => signalBanners(data, { today: TODAY, nowMs: NOW })
    expect(run({ goals, milestones: [], sessions: [] }).length).toBeGreaterThan(0)
    expect(run({ goals, milestones: null, sessions: [] })).toEqual([])
    expect(run({ goals, milestones: [], sessions: null })).toEqual([])
  })

  it('a time of day saved earlier cannot be typed again for the other one', () => {
    expect(validateSection('routine', { bedtime: '07:00' }, ['bedtime'], { wake: '07:00' }).errors.bedtime).toMatch(/can’t be the same/)
    expect(validateSection('routine', { wake: '23:00' }, ['wake'], { bedtime: '23:00' }).errors.wake).toMatch(/can’t be the same/)
    expect(validateSection('routine', { wake: '06:30' }, ['wake'], { bedtime: '23:00' }).ok).toBe(true)
  })

  /** An account row two devices read and write. */
  const shared = () => {
    const account = { state: {}, down: false }
    const device = () => {
      const io = {
        readRemote: vi.fn(async () => {
          if (account.down) throw new Error('offline')
          return account.state
        }),
        saveRemote: vi.fn(async (s) => {
          if (account.down) throw new Error('offline')
          account.state = s
        }),
      }
      const store = createBannerStore({ ...io, debounceMs: 60_000, now: () => NOW })
      store.start({})
      store.receiveRemote(account.state)
      return { store, ...io }
    }
    return { account, device }
  }
  const dismiss = (store, key) => store.update((s, now) => dismissBanner(s, { key, dismissDays: null }, now))
  const debounced = async (fn) => {
    vi.useFakeTimers()
    try {
      fn()
      await vi.advanceTimersByTimeAsync(60_000)
    } finally {
      vi.useRealTimers()
    }
  }

  it('a device with an old copy adds to the account instead of replacing it', async () => {
    const { account, device } = shared()
    const web = device()
    const phone = device()
    await debounced(() => dismiss(web.store, 'ann:sale'))
    await debounced(() => dismiss(phone.store, 'deadline:x')) // the phone has not heard of the web's dismissal yet
    expect(Object.keys(account.state.dismissed).sort()).toEqual(['ann:sale', 'deadline:x'])
    expect(phone.store.get().dismissed['ann:sale']).toBeTruthy()
  })

  it('merging before a write does not undo "show everything again"', async () => {
    const { account, device } = shared()
    const phone = device()
    const web = device()
    vi.useFakeTimers()
    try {
      phone.store.update((s) => setSkipped(s, ['finance_monthly_budget'], true, NOW - 1000))
      dismiss(phone.store, 'ann:sale')
      await vi.advanceTimersByTimeAsync(60_000)
    } finally {
      vi.useRealTimers()
    }
    // The web never received either, then the person chose to see everything again there.
    await debounced(() => web.store.update((s) => resetDismissals(s, NOW + 1000)))
    expect(account.state.skipped.finance_monthly_budget.on).toBe(false)
    expect(web.store.get().skipped.finance_monthly_budget.on).toBe(false)
    expect(isDismissed(web.store.get(), 'ann:sale', NOW + 2000)).toBe(false)
  })

  it('a write that failed is sent by retry, and retry does nothing when there is nothing to send', async () => {
    const { account, device } = shared()
    const web = device()
    account.down = true
    await debounced(() => dismiss(web.store, 'ann:sale'))
    account.down = false
    expect(account.state.dismissed).toBeUndefined()
    await web.store.retry()
    expect(account.state.dismissed['ann:sale']).toBeTruthy()
    web.readRemote.mockClear()
    await web.store.retry()
    expect(web.readRemote).not.toHaveBeenCalled()
  })

  it('flush writes at once without reading first', async () => {
    const { account, device } = shared()
    const web = device()
    dismiss(web.store, 'ann:sale')
    const done = web.store.flush()
    expect(web.saveRemote).toHaveBeenCalledTimes(1) // already asked for, before anything is awaited
    await done
    expect(web.readRemote).not.toHaveBeenCalled()
    expect(account.state.dismissed['ann:sale']).toBeTruthy()
  })

  it('a write still reading when another person signs in never reaches them', async () => {
    let answer
    const saveRemote = vi.fn(async () => {})
    const store = createBannerStore({ readRemote: () => new Promise((r) => (answer = r)), saveRemote, debounceMs: 60_000, now: () => NOW })
    store.start({})
    vi.useFakeTimers()
    try {
      dismiss(store, 'ann:sale')
      await vi.advanceTimersByTimeAsync(60_000)
    } finally {
      vi.useRealTimers()
    }
    store.stop()
    store.start({})
    answer({})
    await new Promise((r) => setTimeout(r, 0))
    expect(saveRemote).not.toHaveBeenCalled()
    expect(store.get().dismissed).toEqual({})
  })
})
