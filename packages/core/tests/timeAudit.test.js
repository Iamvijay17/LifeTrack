import { describe, expect, it } from 'vitest'
import {
  BUILTIN_CATEGORIES,
  categoryIndex,
  categoryOf,
  categoryProblems,
  clipToDay,
  compareRanges,
  crossesMidnight,
  datesTouched,
  dayWindow,
  daySummary,
  endMs,
  entriesToRows,
  entryFromLocal,
  entryKey,
  entryMinutes,
  entryProblems,
  findOverlaps,
  fitToFreeTime,
  isRunning,
  localParts,
  overlapMessage,
  rangeSummary,
  runningEntry,
  stopTimeFor,
  summaryToRows,
  trendBuckets,
  timesFromForm,
} from '../src/timeAudit'
import { compareValue } from '../src/insights'

const TZ = 'Asia/Kolkata'
const at = (date, time, tz = TZ) => entryFromLocal({ date, startTime: time, endTime: time }, tz) // helper only for the start instant
const iso = (date, time, tz = TZ) => entryFromLocal({ date, startTime: time, endTime: '23:59' }, tz).start_at
let n = 0
const entry = (date, from, to, category = 'work', extra = {}) => ({ id: `e${++n}`, category, ...entryFromLocal({ date, startTime: from, endTime: to }, TZ), note: '', source: 'manual', ...extra })
const NOW = Date.parse(iso('2026-12-15', '12:00')) // noon, the 15th

describe('categories', () => {
  it('has the nine built-in kinds and resolves custom ones, even removed', () => {
    expect(BUILTIN_CATEGORIES.map((c) => c.key)).toEqual(['work', 'learning', 'dsa', 'exercise', 'sleep', 'personal', 'entertainment', 'travel', 'other'])
    const idx = categoryIndex([{ id: 'c1', name: 'Reading', color: '#112233', productive: true }])
    expect(categoryOf(idx, 'custom:c1')).toMatchObject({ label: 'Reading', productive: true, custom: true })
    expect(categoryOf(idx, 'custom:gone')).toMatchObject({ label: 'Removed category' })
    expect(categoryOf(idx, 'weird')).toMatchObject({ label: 'Other', productive: false })
    expect(entryKey({ category: 'custom', custom_category_id: 'c1' })).toBe('custom:c1')
    expect(entryKey({ category: 'work' })).toBe('work')
    expect(entryKey({})).toBe('other')
  })
  it('refuses empty, long, duplicate (any case) and bad-colour categories', () => {
    expect(categoryProblems({ name: ' ' })).toEqual(['Give the category a name.'])
    expect(categoryProblems({ name: 'x'.repeat(41) })).toHaveLength(1)
    expect(categoryProblems({ name: 'WORK' })[0]).toMatch(/already exists/)
    expect(categoryProblems({ name: 'reading' }, [{ id: 'a', name: 'Reading' }])[0]).toMatch(/already exists/)
    expect(categoryProblems({ name: 'reading' }, [{ id: 'a', name: 'Reading' }], 'a')).toEqual([]) // editing itself
    expect(categoryProblems({ name: 'ok', color: 'red' })[0]).toMatch(/colour/)
  })
})

describe('building and reading a block', () => {
  it('turns local times into instants, and past-midnight when the end is not after the start', () => {
    const e = entryFromLocal({ date: '2026-12-14', startTime: '23:00', endTime: '01:30' }, TZ)
    expect(entryMinutes(e)).toBe(150)
    expect(localParts(e, TZ)).toEqual({ date: '2026-12-14', startTime: '23:00', endTime: '01:30', endDate: '2026-12-15' })
    expect(entryMinutes(entryFromLocal({ date: '2026-12-14', startTime: '09:00', endTime: '10:15' }, TZ))).toBe(75)
    expect(entryMinutes(entryFromLocal({ date: '2026-12-14', startTime: '09:00', endTime: '10:00', endDate: '2026-12-15' }, TZ))).toBe(25 * 60)
  })
  it('returns null for missing or malformed input', () => {
    expect(entryFromLocal({ date: '2026-12-14', startTime: '9:00', endTime: '10:00' }, TZ)).toBeNull()
    expect(entryFromLocal({ date: 'x', startTime: '09:00', endTime: '10:00' }, TZ)).toBeNull()
    expect(entryFromLocal({ date: '2026-12-14', startTime: '09:00' }, TZ)).toBeNull()
  })
  it('a running block lasts until now and never before it started', () => {
    const r = { id: 'r', category: 'work', start_at: iso('2026-12-15', '10:00'), end_at: null }
    expect(isRunning(r)).toBe(true)
    expect(entryMinutes(r, NOW)).toBe(120)
    expect(endMs(r, Date.parse(r.start_at) - 5000)).toBe(Date.parse(r.start_at))
    expect(runningEntry([entry('2026-12-15', '08:00', '09:00'), r])).toBe(r)
    expect(runningEntry([])).toBeNull()
    expect(localParts(r, TZ).endTime).toBe('')
  })
})

describe('validation', () => {
  const ok = entry('2026-12-15', '08:00', '09:00')
  it('accepts a normal block', () => expect(entryProblems(ok, { nowMs: NOW })).toEqual([]))
  it('refuses the future, an inverted block, more than 24 hours, and bad categories', () => {
    expect(entryProblems({ ...ok, start_at: new Date(NOW + 3600_000).toISOString(), end_at: new Date(NOW + 7200_000).toISOString() }, { nowMs: NOW })).toContain('It cannot start in the future.')
    expect(entryProblems({ ...ok, end_at: ok.start_at }, { nowMs: NOW })).toContain('It has to end after it starts.')
    const long = { ...ok, start_at: iso('2026-12-13', '08:00'), end_at: iso('2026-12-14', '09:00') }
    expect(entryProblems(long, { nowMs: NOW })).toContain('One entry can be at most 24 hours. Split it into two.')
    expect(entryProblems({ ...ok, end_at: new Date(NOW + 3600_000).toISOString() }, { nowMs: NOW })).toContain('It cannot end in the future. Start a timer instead, or end it now.')
    expect(entryProblems({ ...ok, category: 'nope' }, { nowMs: NOW })).toContain('Pick a category.')
    expect(entryProblems({ ...ok, category: 'custom' }, { nowMs: NOW })).toContain('Pick a category.')
    expect(entryProblems({ ...ok, category: 'custom', custom_category_id: 'zz' }, { nowMs: NOW, custom: [] })).toContain('That category no longer exists.')
    expect(entryProblems({ ...ok, category: 'custom', custom_category_id: 'c1' }, { nowMs: NOW, custom: [{ id: 'c1' }] })).toEqual([])
    expect(entryProblems({ ...ok, note: 'x'.repeat(501) }, { nowMs: NOW })).toContain('The note can be at most 500 characters.')
    expect(entryProblems({ category: 'work' }, { nowMs: NOW })).toEqual(['Pick when it started.'])
    expect(entryProblems({ ...ok, end_at: 'garbage' }, { nowMs: NOW })).toContain('Pick when it ended.')
  })
  it('a running block is only checked for its start', () => expect(entryProblems({ ...ok, end_at: null }, { nowMs: NOW })).toEqual([]))
})

describe('midnight', () => {
  const night = entry('2026-12-14', '22:00', '02:00', 'sleep')
  it('cuts a block at midnight for each day, so nothing is counted twice or lost', () => {
    expect(datesTouched(night, TZ, NOW)).toEqual(['2026-12-14', '2026-12-15'])
    expect(crossesMidnight(night, TZ, NOW)).toBe(true)
    const a = clipToDay(night, '2026-12-14', TZ, NOW)
    const b = clipToDay(night, '2026-12-15', TZ, NOW)
    expect((a.to - a.from) / 60000).toBe(120)
    expect((b.to - b.from) / 60000).toBe(120)
    expect(clipToDay(night, '2026-12-16', TZ, NOW)).toBeNull()
    const sA = daySummary([night], '2026-12-14', TZ, [], { nowMs: NOW })
    const sB = daySummary([night], '2026-12-15', TZ, [], { nowMs: NOW })
    expect(sA.sleep + sB.sleep).toBe(240)
    expect(sA.segments.find((s) => s.kind === 'entry')).toMatchObject({ continues: true, continued: false })
    expect(sB.segments.find((s) => s.kind === 'entry')).toMatchObject({ continued: true, continues: false })
  })
  it('a block that ends exactly at midnight belongs to the day before', () => {
    const e = entry('2026-12-14', '20:00', '00:00')
    expect(datesTouched(e, TZ, NOW)).toEqual(['2026-12-14'])
    expect(crossesMidnight(e, TZ, NOW)).toBe(false)
  })
  it('a running timer that started last night is cut at midnight too', () => {
    const r = { id: 'r', category: 'work', start_at: iso('2026-12-14', '23:00'), end_at: null }
    expect(datesTouched(r, TZ, NOW)).toEqual(['2026-12-14', '2026-12-15'])
    expect(daySummary([r], '2026-12-14', TZ, [], { nowMs: NOW }).tracked).toBe(60)
    expect(daySummary([r], '2026-12-15', TZ, [], { nowMs: NOW }).tracked).toBe(12 * 60)
  })
})

describe('daylight saving', () => {
  it('a spring-forward day is 23 hours long and a fall-back day 25', () => {
    expect(dayWindow('2026-03-08', 'America/New_York').minutes).toBe(23 * 60)
    expect(dayWindow('2026-11-01', 'America/New_York').minutes).toBe(25 * 60)
    expect(dayWindow('2026-12-15', TZ).minutes).toBe(24 * 60)
  })
  it('a whole logged day on a 23-hour day leaves no negative untracked time', () => {
    const NY = 'America/New_York'
    const all = { id: 'x', category: 'work', ...entryFromLocal({ date: '2026-03-08', startTime: '00:00', endTime: '00:00', endDate: '2026-03-09' }, NY) }
    const s = daySummary([all], '2026-03-08', NY, [], { nowMs: Date.parse('2026-03-10T12:00:00Z') })
    expect(s.dayMinutes).toBe(1380)
    expect(s.tracked).toBe(1380)
    expect(s.untracked).toBe(0)
  })
})

describe('overlaps', () => {
  const a = entry('2026-12-15', '09:00', '11:00')
  const b = entry('2026-12-15', '13:00', '14:00')
  it('finds every clash, ignores the entry being edited, and lets blocks touch end to start', () => {
    expect(findOverlaps([a, b], entry('2026-12-15', '10:30', '13:30'), NOW).map((e) => e.id)).toEqual([a.id, b.id])
    expect(findOverlaps([a, b], { ...a }, NOW)).toEqual([]) // itself
    expect(findOverlaps([a, b], entry('2026-12-15', '11:00', '13:00'), NOW)).toEqual([]) // touching is fine
  })
  it('a running timer clashes with what happens after it started', () => {
    const r = { id: 'r', category: 'work', start_at: iso('2026-12-15', '10:30'), end_at: null }
    expect(findOverlaps([r], entry('2026-12-15', '10:00', '11:00'), NOW)).toHaveLength(1)
    expect(findOverlaps([r], entry('2026-12-15', '09:00', '10:30'), NOW)).toHaveLength(0)
  })
  it('on a tie between two free stretches keeps the earlier one', () => {
    const cand = entry('2026-12-15', '08:00', '12:00')
    expect(fitToFreeTime([a], cand, NOW)).toEqual({ start_at: cand.start_at, end_at: iso('2026-12-15', '09:00') }) // 08:00-09:00 and 11:00-12:00 are both an hour
  })
  it('picks the longer gap', () => {
    const cand = entry('2026-12-15', '08:30', '12:00')
    expect(fitToFreeTime([a], cand, NOW)).toEqual({ start_at: iso('2026-12-15', '11:00'), end_at: cand.end_at })
    expect(fitToFreeTime([entry('2026-12-15', '07:00', '13:00')], cand, NOW)).toBeNull()
    expect(fitToFreeTime([], cand, NOW)).toEqual({ start_at: cand.start_at, end_at: cand.end_at })
  })
  it('words the clash for people', () => {
    const idx = categoryIndex([])
    expect(overlapMessage([], idx, TZ, NOW)).toBe('')
    expect(overlapMessage([a], idx, TZ, NOW)).toBe('That time is already logged as Work (9:00 AM to 11:00 AM).')
    const r = { id: 'r', category: 'travel', start_at: iso('2026-12-15', '10:30'), end_at: null }
    expect(overlapMessage([r], idx, TZ, NOW)).toMatch(/Travel \(10:30 AM to now\)/)
    expect(overlapMessage([a, b, a, b], idx, TZ, NOW)).toMatch(/and 1 more/)
  })
})

describe('a day', () => {
  const idx = categoryIndex([{ id: 'c1', name: 'Reading', color: '#123456', productive: true }])
  const day = [
    entry('2026-12-15', '00:00', '06:00', 'sleep'),
    entry('2026-12-15', '09:00', '11:00', 'work'),
    entry('2026-12-15', '11:00', '11:30', 'dsa'),
    entry('2026-12-15', '11:30', '12:00', 'entertainment'),
    entry('2026-12-15', '07:00', '07:30', 'custom', { custom_category_id: 'c1' }),
  ]
  const s = daySummary(day, '2026-12-15', TZ, idx, { nowMs: NOW })
  it('adds up tracked, productive, other, sleep, work and study', () => {
    expect(s).toMatchObject({ tracked: 570, sleep: 360, productive: 180, nonProductive: 30, work: 120, study: 30, hasData: true })
    expect(s.byCategory.map((c) => c.key)).toEqual(['sleep', 'work', 'custom:c1', 'dsa', 'entertainment'].sort((x, y) => s.byCategory.find((c) => c.key === y).minutes - s.byCategory.find((c) => c.key === x).minutes))
  })
  it('keeps untracked and remaining apart from everything logged', () => {
    expect(s.elapsed).toBe(720)
    expect(s.untracked).toBe(150) // 06:00-07:00, 07:30-09:00
    expect(s.remaining).toBe(720)
    expect(s.coverage).toBeCloseTo(0.79, 2)
    expect(s.tracked + s.untracked).toBe(s.elapsed)
  })
  it('measures productivity against awake logged time only, and says null when none was logged', () => {
    expect(s.productivityPct).toBe(Math.round((180 / 210) * 100))
    expect(daySummary([entry('2026-12-15', '00:00', '06:00', 'sleep')], '2026-12-15', TZ, idx, { nowMs: NOW }).productivityPct).toBeNull()
    const none = daySummary([], '2026-12-15', TZ, idx, { nowMs: NOW })
    expect(none).toMatchObject({ hasData: false, tracked: 0, productivityPct: null, untracked: 720 })
  })
  it('lays the day out as entries, untracked gaps and the time still to come', () => {
    const kinds = s.segments.map((x) => x.kind)
    expect(kinds).toEqual(['entry', 'untracked', 'entry', 'untracked', 'entry', 'entry', 'entry', 'upcoming'])
    expect(s.segments.at(-1)).toMatchObject({ kind: 'upcoming', startMin: 720, endMin: 1440 })
    expect(s.segments.filter((x) => x.kind !== 'upcoming').reduce((t, x) => t + x.minutes, 0)).toBe(720)
  })
  it('a past day has no remaining time and a future day has no elapsed time', () => {
    expect(daySummary([], '2026-12-10', TZ, idx, { nowMs: NOW })).toMatchObject({ elapsed: 1440, remaining: 0, untracked: 1440 })
    expect(daySummary([], '2026-12-20', TZ, idx, { nowMs: NOW })).toMatchObject({ elapsed: 0, remaining: 1440, untracked: 0, coverage: null })
  })
  it('a running timer counts up to now', () => {
    const r = { id: 'r', category: 'work', start_at: iso('2026-12-15', '11:00'), end_at: null }
    const t = daySummary([r], '2026-12-15', TZ, idx, { nowMs: NOW })
    expect(t.tracked).toBe(60)
    expect(t.segments.find((x) => x.kind === 'entry')).toMatchObject({ running: true })
  })
})

describe('a range', () => {
  const idx = categoryIndex([])
  const list = [entry('2026-12-14', '09:00', '13:00', 'work'), entry('2026-12-15', '09:00', '10:00', 'work'), entry('2026-12-15', '10:00', '11:00', 'sleep')]
  const r = rangeSummary(list, { from: '2026-12-13', to: '2026-12-20' }, TZ, idx, { nowMs: NOW, today: '2026-12-15' })
  it('cuts at today, counts tracked days and averages over them only', () => {
    expect(r.days).toBe(3)
    expect(r.trackedDays).toBe(2)
    expect(r.totals).toMatchObject({ tracked: 360, work: 300, sleep: 60 })
    expect(r.avgPerTrackedDay).toMatchObject({ tracked: 180, work: 150 })
    expect(r.productivityPct).toBe(100)
    expect(r.byCategory[0]).toMatchObject({ key: 'work', minutes: 300 })
  })
  it('is "no data" for a range with nothing logged, with null averages', () => {
    const e = rangeSummary([], { from: '2026-12-01', to: '2026-12-07' }, TZ, idx, { nowMs: NOW, today: '2026-12-15' })
    expect(e).toMatchObject({ hasData: false, trackedDays: 0, productivityPct: null })
    expect(e.avgPerTrackedDay.tracked).toBeNull()
    expect(rangeSummary([], { from: '2026-12-20', to: '2026-12-22' }, TZ, idx, { nowMs: NOW, today: '2026-12-15' }).days).toBe(0)
  })
  it('buckets days into weeks and months with gaps as null', () => {
    const weeks = trendBuckets(r.rows, 'week', 1)
    expect(weeks).toHaveLength(2) // Sun 13th belongs to the week of the 7th
    expect(weeks[0]).toMatchObject({ key: '2026-12-07', trackedDays: 0, tracked: null })
    expect(weeks[1]).toMatchObject({ key: '2026-12-14', trackedDays: 2, tracked: 180 })
    expect(trendBuckets(r.rows, 'month')[0]).toMatchObject({ key: '2026-12-01', total: 360 })
    expect(trendBuckets(r.rows, 'day')).toHaveLength(3)
  })
})

describe('comparing two ranges', () => {
  const idx = categoryIndex([])
  const mk = (list, from, to) => rangeSummary(list, { from, to }, TZ, idx, { nowMs: NOW, today: '2026-12-15' })
  it('compares per tracked day and calls each change better or worse by its own direction', () => {
    const cur = mk([entry('2026-12-15', '09:00', '12:00', 'work')], '2026-12-15', '2026-12-15')
    const prev = mk([entry('2026-12-14', '09:00', '10:00', 'work')], '2026-12-14', '2026-12-14')
    const c = compareRanges(cur, prev, compareValue)
    expect(c.comparable).toBe(true)
    expect(c.metrics.find((m) => m.key === 'productive')).toMatchObject({ cur: 180, prev: 60, verdict: 'better' })
    expect(c.metrics.find((m) => m.key === 'tracked').verdict).toBe('changed') // neither direction is good
    expect(c.productivity).toMatchObject({ cur: 100, prev: 100, verdict: 'same' })
    expect(c.categories[0]).toMatchObject({ key: 'work', cur: 180, prev: 60 })
  })
  it('is unavailable (never zero) when one side has nothing logged', () => {
    const cur = mk([entry('2026-12-15', '09:00', '12:00', 'work')], '2026-12-15', '2026-12-15')
    const prev = mk([], '2026-12-14', '2026-12-14')
    const c = compareRanges(cur, prev, compareValue)
    expect(c.comparable).toBe(false)
    expect(c.metrics.every((m) => m.verdict === 'unavailable' && m.pct === null)).toBe(true)
    expect(c.categories[0]).toMatchObject({ prev: null, verdict: 'unavailable' })
  })
  it('a category present on one side only is compared with a real zero when both sides logged something', () => {
    const cur = mk([entry('2026-12-15', '09:00', '10:00', 'work')], '2026-12-15', '2026-12-15')
    const prev = mk([entry('2026-12-14', '09:00', '10:00', 'travel')], '2026-12-14', '2026-12-14')
    const t = compareRanges(cur, prev, compareValue).categories.find((x) => x.key === 'travel')
    expect(t).toMatchObject({ cur: 0, prev: 60 })
  })
})

describe('exports', () => {
  it('writes one line per entry with local dates and the midnight flag', () => {
    const rows = entriesToRows([entry('2026-12-14', '22:00', '02:00', 'sleep', { note: 'night' }), { id: 'r', category: 'work', start_at: iso('2026-12-15', '10:00'), end_at: null, source: 'timer' }], TZ, [], NOW)
    expect(rows[0][0]).toBe('Date')
    expect(rows[1]).toEqual(['2026-12-14', '22:00', '02:00', 240, 4, 'Sleep', 'Sleep', 'Yes', 'night', 'manual'])
    expect(rows[2]).toEqual(['2026-12-15', '10:00', 'running', 120, 2, 'Work', 'Yes', 'No', '', 'timer'])
  })
  it('writes one line per day and leaves untracked empty for days with nothing logged', () => {
    const r = rangeSummary([entry('2026-12-14', '09:00', '10:00')], { from: '2026-12-13', to: '2026-12-14' }, TZ, [], { nowMs: NOW, today: '2026-12-15' })
    const rows = summaryToRows(r)
    expect(rows[1].slice(0, 2)).toEqual(['2026-12-13', 0])
    expect(rows[1][7]).toBe('')
    expect(rows[2][7]).toBe(1380)
  })
  it('uses the helper at() consistently', () => expect(at('2026-12-15', '10:00').start_at).toBe(iso('2026-12-15', '10:00')))
})

describe('where a timer may stop', () => {
  const running = { id: 'r', category: 'work', start_at: iso('2026-12-15', '09:00'), end_at: null }
  it('stops now when nothing is in the way', () => {
    expect(stopTimeFor([running], running, NOW)).toEqual({ endMs: NOW, limitedBy: null })
  })
  it('stops at the start of an entry logged by hand while it ran', () => {
    const later = entry('2026-12-15', '10:30', '11:00', 'personal')
    expect(stopTimeFor([running, later], running, NOW)).toEqual({ endMs: Date.parse(later.start_at), limitedBy: 'next' })
  })
  it('ignores entries from before it started, and cuts a forgotten timer at 24 hours', () => {
    const before = entry('2026-12-15', '07:00', '08:00')
    expect(stopTimeFor([before, running], running, NOW).limitedBy).toBeNull()
    const old = { ...running, start_at: iso('2026-12-13', '09:00') }
    expect(stopTimeFor([old], old, NOW)).toEqual({ endMs: Date.parse(old.start_at) + 24 * 3600_000, limitedBy: 'max' })
  })
})

describe('regressions: the form and timers', () => {
  const tz = 'Asia/Kolkata'
  const timer = { id: 't', start_at: '2026-12-14T04:30:05.000Z', end_at: '2026-12-14T04:30:40.000Z' } // 10:00:05 to 10:00:40
  const form = (e) => {
    const { date, startTime, endTime } = localParts(e, tz) // the fields the web and phone forms hold
    return { date, startTime, endTime }
  }
  const times = (e) => ({ start_at: e.start_at, end_at: e.end_at })

  it('keeps the seconds of a side that was not edited', () => {
    expect(timesFromForm(timer, form(timer), tz)).toEqual(times(timer))
    const later = timesFromForm(timer, { ...form(timer), endTime: '10:30' }, tz)
    expect(later).toEqual({ start_at: timer.start_at, end_at: '2026-12-14T05:00:00.000Z' })
    const running = { id: 'r', start_at: timer.start_at, end_at: null }
    expect(timesFromForm(running, form(running), tz)).toEqual({ start_at: timer.start_at, end_at: null })
  })
  it('keeps the old end only while the form still means that minute', () => {
    // 23:00 to 01:00 the next day; moving the start to 00:30 makes "01:00" the same day, not the next one.
    const night = { id: 'n', start_at: '2026-12-10T17:30:10.000Z', end_at: '2026-12-10T19:30:20.000Z' }
    expect(timesFromForm(night, { ...form(night), startTime: '00:30' }, tz)).toEqual({ start_at: '2026-12-09T19:00:00.000Z', end_at: '2026-12-09T19:30:00.000Z' })
  })
  it('prefills a gap between timer entries without touching either of them', () => {
    const a = { id: 'a', category: 'work', start_at: '2026-12-15T04:30:10.000Z', end_at: '2026-12-15T04:45:20.000Z' }
    const b = { id: 'b', category: 'work', start_at: '2026-12-15T05:30:40.500Z', end_at: '2026-12-15T06:00:00.000Z' }
    const day = daySummary([a, b], '2026-12-15', tz, categoryIndex(), { nowMs: Date.parse('2026-12-16T08:00:00Z') })
    const gap = day.segments.filter((x) => x.kind === 'untracked')[1]
    const range = { start_at: new Date(gap.fromMs).toISOString(), end_at: new Date(gap.toMs).toISOString() }
    expect(range).toEqual({ start_at: a.end_at, end_at: b.start_at })
    expect(findOverlaps([a, b], timesFromForm(range, form(range), tz), Date.now())).toEqual([])
  })
  it('counts a forgotten running timer for 24 hours at most, as stopping it would', () => {
    const e = { id: 'f', category: 'work', start_at: '2026-12-13T03:30:00.000Z', end_at: null }
    const sum = rangeSummary([e], { from: '2026-12-13', to: '2026-12-19' }, tz, categoryIndex(), { nowMs: Date.parse('2026-12-16T12:30:00Z'), today: '2026-12-16' })
    expect(sum.totals.tracked).toBe(24 * 60)
    expect(sum.trackedDays).toBe(2)
  })
})
