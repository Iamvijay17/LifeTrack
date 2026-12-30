import { describe, expect, it } from 'vitest'
import {
  BANNER_KINDS,
  DAY_MS,
  EMPTY_STATE,
  compareVersions,
  dismissBanner,
  isDismissed,
  markTip,
  markWhatsNewSeen,
  mergeBannerState,
  normalizeAction,
  normalizeBanner,
  normalizeBannerState,
  recordImpression,
  resetDismissals,
  selectBanners,
  setBannerPrefs,
  setSkipped,
  slotOpen,
  tipSeen,
} from '../src/banners'

const NOW = Date.parse('2026-12-15T10:00:00Z')
const b = (over = {}) => ({ key: 'k1', kind: 'promo', title: 'Hello', ...over })
const pick = (cands, ctx = {}) => selectBanners(cands, { nowMs: NOW, state: EMPTY_STATE, session: { shown: new Set() }, ...ctx })
const keys = (r) => r.visible.map((x) => x.key)
const why = (r, key) => r.hidden.find((h) => h.key === key)?.reason

describe('normalizeAction: a button can only do one of a fixed set of things', () => {
  it('accepts app routes, https links, built-in dialogs, the drawer, skip and dismiss', () => {
    expect(normalizeAction({ type: 'route', to: '/finance' })).toEqual({ type: 'route', to: '/finance' })
    expect(normalizeAction({ type: 'route', to: '/goals?tab=active#top' })).toBeTruthy()
    expect(normalizeAction({ type: 'url', href: 'https://example.com/a?b=1' })).toEqual({ type: 'url', href: 'https://example.com/a?b=1' })
    expect(normalizeAction({ type: 'modal', modal: 'missing-info', section: 'finance' })).toEqual({ type: 'modal', modal: 'missing-info', section: 'finance' })
    expect(normalizeAction({ type: 'drawer', drawer: 'notifications' })).toBeTruthy()
    expect(normalizeAction({ type: 'skip', section: 'career' })).toEqual({ type: 'skip', section: 'career' })
    expect(normalizeAction({ type: 'dismiss' })).toEqual({ type: 'dismiss' })
  })
  it.each([
    [{ type: 'route', to: '//evil.example' }],
    [{ type: 'route', to: '/\\evil' }],
    [{ type: 'route', to: 'finance' }],
    [{ type: 'route', to: '/a b' }],
    [{ type: 'url', href: 'javascript:alert(1)' }],
    [{ type: 'url', href: 'http://insecure.example' }],
    [{ type: 'url', href: 'not a url' }],
    [{ type: 'modal', modal: 'rm -rf' }],
    [{ type: 'drawer', drawer: 'other' }],
    [{ type: 'skip', section: 'Bad Section' }],
    [{ type: 'eval', code: 'x' }],
    [null],
    ['x'],
  ])('refuses %j', (a) => expect(normalizeAction(a)).toBeNull())
})

describe('normalizeBanner', () => {
  it('fills defaults from the kind and drops unknown fields', () => {
    const n = normalizeBanner(b({ kind: 'maintenance', extra: 'x', icon: 'nope', illustration: 'http://x/y.png', priority: 1000 }))
    expect(n).toMatchObject({ key: 'k1', kind: 'maintenance', severity: 'critical', icon: 'wrench', illustration: null, priority: BANNER_KINDS.maintenance.priority, dismissible: true })
    expect(n.extra).toBeUndefined()
  })
  it('refuses a banner with no title, no usable key, an unknown kind or an end before its start', () => {
    expect(normalizeBanner(b({ title: '  ' }))).toBeNull()
    expect(normalizeBanner(b({ key: 'has space' }))).toBeNull()
    expect(normalizeBanner(b({ key: 'x'.repeat(121) }))).toBeNull()
    expect(normalizeBanner(b({ kind: 'spam' }))).toBeNull()
    expect(normalizeBanner(b({ starts_at: '2026-12-02T00:00:00Z', ends_at: '2026-12-01T00:00:00Z' }))).toBeNull()
    expect(normalizeBanner(null)).toBeNull()
  })
  it('bounds long text and drops a button without a valid action or a label', () => {
    const n = normalizeBanner(b({ title: 'T'.repeat(300), body: 'B'.repeat(900), primary: { label: 'Go', action: { type: 'url', href: 'http://x.test' } }, secondary: { label: '', action: { type: 'dismiss' } } }))
    expect(n.title).toHaveLength(90)
    expect(n.body).toHaveLength(280)
    expect(n.primary).toBeNull()
    expect(n.secondary).toBeNull()
  })
  it('keeps dismissDays null (for good) and honours explicit values', () => {
    expect(normalizeBanner(b({ dismiss_days: null })).dismissDays).toBeNull()
    expect(normalizeBanner(b({ kind: 'deadline', dismiss_days: 5 })).dismissDays).toBe(5)
    expect(normalizeBanner(b({ kind: 'deadline' })).dismissDays).toBe(1)
  })
})

describe('selectBanners: display intelligence', () => {
  it('shows the highest priority first, then the louder severity, then the key', () => {
    const r = pick([b({ key: 'b', kind: 'feature', priority: 30 }), b({ key: 'a', kind: 'feature', priority: 30 }), b({ key: 'c', kind: 'feature', priority: 50 })])
    expect(keys(r)).toEqual(['c', 'a', 'b'])
  })
  it('only shows the loudest tier: a promotion never sits beside a warning', () => {
    const r = pick([b({ key: 'promo', kind: 'promo' }), b({ key: 'warn', kind: 'deadline' })])
    expect(keys(r)).toEqual(['warn'])
    expect(why(r, 'promo')).toBe('outranked')
  })
  it('a critical notice outranks warnings', () => {
    const r = pick([b({ key: 'w', kind: 'deadline', priority: 99 }), b({ key: 'm', kind: 'maintenance', priority: 10 })])
    expect(keys(r)).toEqual(['m'])
  })
  it('never shows more than the carousel holds, and reports the rest', () => {
    const many = Array.from({ length: 6 }, (_, i) => b({ key: `f${i}`, kind: 'feature', priority: 30 - i }))
    const r = pick(many)
    expect(r.visible).toHaveLength(3)
    expect(r.hidden.filter((h) => h.reason === 'over-limit')).toHaveLength(3)
  })
  it('drops duplicates (same key) keeping the higher priority', () => {
    const r = pick([b({ key: 'd', priority: 10, title: 'low' }), b({ key: 'd', priority: 90, title: 'high' })])
    expect(r.visible).toHaveLength(1)
    expect(r.visible[0].title).toBe('high')
    expect(why(r, 'd')).toBe('duplicate')
  })
  it('keeps one banner per group', () => {
    const r = pick([b({ key: 's1', kind: 'missing_info', priority: 70 }), b({ key: 's2', kind: 'missing_info', priority: 60 }), b({ key: 's3', kind: 'profile_completion', priority: 65 })])
    expect(keys(r)).toEqual(['s1'])
    expect(why(r, 's3')).toBe('same-group')
  })
  it('honours start and end dates (expired and not-yet-started banners disappear)', () => {
    const r = pick([b({ key: 'old', ends_at: new Date(NOW - 1000).toISOString() }), b({ key: 'soon', starts_at: new Date(NOW + 1000).toISOString() }), b({ key: 'live', starts_at: new Date(NOW - 1000).toISOString(), ends_at: new Date(NOW + 1000).toISOString() })])
    expect(keys(r)).toEqual(['live'])
    expect(why(r, 'old')).toBe('expired')
    expect(why(r, 'soon')).toBe('not-started')
  })
  it('an announcement expires at its end time exactly', () => {
    const c = [b({ ends_at: new Date(NOW + 60_000).toISOString() })]
    expect(keys(selectBanners(c, { nowMs: NOW + 59_999 }))).toEqual(['k1'])
    expect(keys(selectBanners(c, { nowMs: NOW + 60_000 }))).toEqual([])
  })
  it('reports invalid candidates and never throws on junk', () => {
    const r = pick([null, 5, { kind: 'promo' }, b()])
    expect(keys(r)).toEqual(['k1'])
    expect(r.hidden.filter((h) => h.reason === 'invalid')).toHaveLength(3)
    expect(() => selectBanners(undefined, { nowMs: NOW })).not.toThrow()
  })
  it('hides a banner on the screens it asks to avoid', () => {
    const c = [b({ hide_on: ['/finance'] })]
    expect(keys(pick(c, { path: '/finance' }))).toEqual([])
    expect(keys(pick(c, { path: '/finance/budgets' }))).toEqual([])
    expect(keys(pick(c, { path: '/financeX' }))).toEqual(['k1'])
    expect(keys(pick(c, { path: '/planner' }))).toEqual(['k1'])
  })
  it('respects the person switching promotions off, but never hides a critical notice', () => {
    const state = setBannerPrefs(EMPTY_STATE, { promotions: false }, NOW)
    const r = pick([b({ key: 'p', kind: 'promo' }), b({ key: 'f', kind: 'feature' }), b({ key: 'm', kind: 'maintenance' }), b({ key: 'd', kind: 'deadline' })], { state })
    expect(keys(r)).toEqual(['m'])
    expect(why(r, 'p')).toBe('opted-out')
    expect(keys(pick([b({ key: 'p', kind: 'promo' }), b({ key: 'd', kind: 'deadline' })], { state }))).toEqual(['d'])
    expect(keys(pick([b({ key: 'p', kind: 'promo' })], { state }))).toEqual([])
  })
})

describe('dismissal persistence', () => {
  it('a permanent dismissal (announcements) never ends', () => {
    const banner = normalizeBanner(b())
    const s = dismissBanner(EMPTY_STATE, banner, NOW)
    expect(isDismissed(s, 'k1', NOW + 400 * DAY_MS)).toBe(true)
    expect(keys(pick([b()], { state: s, nowMs: NOW + 400 * DAY_MS }))).toEqual([])
  })
  it('a timed dismissal ends after its days: a missing-info banner comes back after 3 days', () => {
    const banner = normalizeBanner(b({ kind: 'missing_info', group: null }))
    const s = dismissBanner(EMPTY_STATE, banner, NOW)
    expect(isDismissed(s, 'k1', NOW + 2 * DAY_MS)).toBe(true)
    expect(isDismissed(s, 'k1', NOW + 3 * DAY_MS)).toBe(false)
  })
  it('survives a round trip through storage and a bad write', () => {
    const s = dismissBanner(EMPTY_STATE, normalizeBanner(b()), NOW)
    expect(normalizeBannerState(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(normalizeBannerState('garbage')).toEqual(EMPTY_STATE)
    expect(normalizeBannerState({ dismissed: { x: 'no', y: { at: 'no' } }, seen: { z: { n: -1 } }, whatsnew: 'v-one' })).toEqual(EMPTY_STATE)
  })
  it('"show everything again" cancels earlier dismissals and skips but not later ones', () => {
    let s = dismissBanner(EMPTY_STATE, normalizeBanner(b()), NOW)
    s = setSkipped(s, ['finance_monthly_budget'], true, NOW)
    s = resetDismissals(s, NOW + 1000)
    expect(isDismissed(s, 'k1', NOW + 2000)).toBe(false)
    expect(s.skipped.finance_monthly_budget.on).toBe(false)
    s = dismissBanner(s, normalizeBanner(b()), NOW + 3000)
    expect(isDismissed(s, 'k1', NOW + 4000)).toBe(true)
  })
  it('caps how much it remembers', () => {
    let s = EMPTY_STATE
    for (let i = 0; i < 400; i++) s = dismissBanner(s, normalizeBanner(b({ key: `k${i}` })), NOW + i)
    expect(Object.keys(s.dismissed).length).toBeLessThanOrEqual(150)
    expect(isDismissed(s, 'k399', NOW + 500)).toBe(true) // the newest are kept
    expect(isDismissed(s, 'k0', NOW + 500)).toBe(false)
  })
})

describe('frequency limits and repeated announcements', () => {
  const promo = b({ kind: 'promo' }) // max 3 impressions, 24 h cooldown
  it('does not start a promotion again inside its cooldown, but does after it', () => {
    const s = recordImpression(EMPTY_STATE, 'k1', NOW)
    expect(keys(pick([promo], { state: s, nowMs: NOW + 3_600_000 }))).toEqual([])
    expect(why(pick([promo], { state: s, nowMs: NOW + 3_600_000 }), 'k1')).toBe('frequency')
    expect(keys(pick([promo], { state: s, nowMs: NOW + 25 * 3_600_000 }))).toEqual(['k1'])
  })
  it('stops after the maximum number of impressions', () => {
    let s = EMPTY_STATE
    for (let i = 0; i < 3; i++) s = recordImpression(s, 'k1', NOW + i * 2 * DAY_MS)
    expect(keys(pick([promo], { state: s, nowMs: NOW + 30 * DAY_MS }))).toEqual([])
  })
  it('a banner shown this session keeps showing, even though its cooldown has started', () => {
    const s = recordImpression(EMPTY_STATE, 'k1', NOW)
    expect(keys(pick([promo], { state: s, session: { shown: new Set(['k1']) } }))).toEqual(['k1'])
  })
  it('limits come from the banner itself when it sets them', () => {
    const s = recordImpression(EMPTY_STATE, 'k1', NOW)
    expect(keys(pick([b({ kind: 'deadline' })], { state: s }))).toEqual(['k1']) // no limit for deadlines
    expect(keys(pick([b({ max_impressions: 1, cooldown_hours: 0 })], { state: s }))).toEqual([])
  })
})

describe('banner state: preferences, tips, skips, version', () => {
  it('records tips and the last release notes seen, never going backwards', () => {
    let s = markTip(EMPTY_STATE, 'tip:a', NOW)
    expect(tipSeen(s, 'tip:a')).toBe(true)
    expect(tipSeen(s, 'tip:b')).toBe(false)
    s = markWhatsNewSeen(s, '2.9.18', NOW)
    expect(markWhatsNewSeen(s, '2.9.17', NOW).whatsnew).toBe('2.9.18')
  })
  it('compares versions numerically', () => {
    expect(compareVersions('2.10.0', '2.9.17')).toBe(1)
    expect(compareVersions('2.9.17', '2.9.17')).toBe(0)
    expect(compareVersions('2.9', '2.9.0')).toBe(0)
    expect(compareVersions('', '1.0.0')).toBe(-1)
    expect(compareVersions('x', 'y')).toBe(0)
  })
  it('setBannerPrefs ignores unknown preferences', () => {
    expect(setBannerPrefs(EMPTY_STATE, { tips: false, hack: false }, NOW).prefs).toEqual({ promotions: true, tips: false })
  })
})

describe('mergeBannerState: two devices end up identical', () => {
  const dev1 = () => dismissBanner(recordImpression(setSkipped(EMPTY_STATE, ['a_b'], true, NOW), 'p', NOW), normalizeBanner(b({ key: 'only1' })), NOW + 10)
  const dev2 = () => markWhatsNewSeen(dismissBanner(recordImpression(recordImpression(EMPTY_STATE, 'p', NOW + 5), 'p', NOW + 9), normalizeBanner(b({ key: 'only2' })), NOW + 20), '2.9.18', NOW + 30)
  it('takes the union of dismissals, the larger counters and the newer skip', () => {
    const m = mergeBannerState(dev1(), dev2())
    expect(Object.keys(m.dismissed).sort()).toEqual(['only1', 'only2'])
    expect(m.seen.p.n).toBe(2)
    expect(m.seen.p.last).toBe(NOW + 9)
    expect(m.skipped.a_b.on).toBe(true)
    expect(m.whatsnew).toBe('2.9.18')
  })
  it('is commutative and idempotent', () => {
    const ab = mergeBannerState(dev1(), dev2())
    expect(mergeBannerState(dev2(), dev1())).toEqual(ab)
    expect(mergeBannerState(ab, ab)).toEqual(ab)
    expect(mergeBannerState(ab, dev1())).toEqual(ab)
  })
  it('a later "restore" of a skipped field wins over the earlier skip on the other device', () => {
    const skipped = setSkipped(EMPTY_STATE, ['finance_monthly_budget'], true, NOW)
    const restored = setSkipped(skipped, ['finance_monthly_budget'], false, NOW + 5000)
    expect(mergeBannerState(skipped, restored).skipped.finance_monthly_budget.on).toBe(false)
    expect(mergeBannerState(restored, skipped).skipped.finance_monthly_budget.on).toBe(false)
  })
  it('the newer preference wins', () => {
    const a = setBannerPrefs(EMPTY_STATE, { promotions: false }, NOW)
    const c = setBannerPrefs(EMPTY_STATE, { promotions: true }, NOW + 1)
    expect(mergeBannerState(a, c).prefs.promotions).toBe(true)
    expect(mergeBannerState(c, a).prefs.promotions).toBe(true)
  })
})

describe('slotOpen: a banner does not push down a page that is in use', () => {
  const banner = (over) => ({ severity: 'info', source: 'announcement', ...over })
  const open = (banners, over) => slotOpen({ banners, inUse: false, wasOpen: false, ...over })
  it('opens with a page, or while it is out of sight, and stays open until there is nothing left', () => {
    expect(open([banner()])).toBe(true)
    expect(open([banner()], { inUse: true })).toBe(false)
    expect(open([banner()], { inUse: true, wasOpen: true })).toBe(true)
    expect(open([], { wasOpen: true })).toBe(false)
  })
  it('lets a critical notice, and the answer to something just done, in at once', () => {
    expect(open([banner({ severity: 'critical' })], { inUse: true })).toBe(true)
    expect(open([banner(), banner({ source: 'local' })], { inUse: true })).toBe(true)
  })
})
