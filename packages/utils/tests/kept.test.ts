// Days, offsets, formatters and comparers are worked out once and kept. These hold that nothing an answer says depends on that.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addDays, timeStrInTz, compareNames, compareText, dateStrInTz, diffDays, fmtMl, formatNumber, groupBy, isValidDay, startOfWeek, weekday, zonedToMs } from '../src'

let seed = 7
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const DAY = 86_400_000

afterEach(() => vi.restoreAllMocks())

describe('dateStrInTz', () => {
  // Clocks that change by an hour, by half an hour, around Ramadan, never, and offsets of a quarter of an hour.
  const ZONES = ['Asia/Kolkata', 'America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe', 'Africa/Casablanca', 'America/St_Johns', 'Asia/Kathmandu', 'Pacific/Kiritimati', 'UTC']
  const asked = (ms: number, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)

  it.each(ZONES)('says what Intl says, also around midnight and in the weeks the clocks change (%s)', (tz) => {
    const plain = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    for (let i = 0; i < 400; i++) {
      const ms = Date.UTC(2024, 0, 1) + Math.floor(rnd() * 4 * 365 * DAY)
      expect(dateStrInTz(ms, tz)).toBe(plain.format(ms))
      const midnight = zonedToMs(plain.format(ms), '00:00', tz)
      for (const t of [midnight - 1, midnight, midnight + 1]) expect(dateStrInTz(t, tz)).toBe(plain.format(t))
    }
  })
  it('is right on the days New York changes its clocks', () => {
    for (const at of ['2026-03-08T04:59:59Z', '2026-03-08T05:00:00Z', '2026-03-09T03:59:59Z', '2026-03-09T04:00:00Z', '2026-11-01T03:59:59Z', '2026-11-01T04:00:00Z', '2026-11-02T04:59:59Z', '2026-11-02T05:00:00Z'])
      expect(dateStrInTz(at, 'America/New_York')).toBe(asked(Date.parse(at), 'America/New_York'))
  })
  it('still refuses what is not a time', () => {
    expect(() => dateStrInTz('nonsense')).toThrow(RangeError)
    expect(() => dateStrInTz(0, 'Not/AZone')).toThrow(RangeError)
  })
  it('asks the platform twice a week of history at most, not once per record', () => {
    const ask = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    for (let i = 0; i < 3000; i++) dateStrInTz(Date.UTC(2031, 0, 1) + Math.floor(rnd() * 365 * DAY), 'Asia/Tokyo')
    expect(ask.mock.calls.length).toBeLessThanOrEqual(54)
  })
})

describe('day arithmetic', () => {
  it('answers the same the second time, for days that exist and text that is not a day', () => {
    for (let round = 0; round < 2; round++) {
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
      expect(addDays('2024-02-29', 365)).toBe('2025-02-28')
      expect(addDays('2026-02-31', 0)).toBe('2026-03-03') // rolls over, as Date does
      expect(isValidDay('2026-02-31')).toBe(false)
      expect(isValidDay('2026-02-28')).toBe(true)
      expect(() => addDays('nonsense', 1)).toThrow(RangeError)
      expect(weekday('nonsense')).toBeNaN()
      expect(diffDays('2026-03-01', '2026-02-01')).toBe(28)
    }
  })
  it('knows the weekday before 1970 too', () => {
    for (let i = -40_000; i < 40_000; i += 13) {
      const d = addDays('1970-01-01', i)
      expect(weekday(d)).toBe(new Date(`${d}T00:00:00Z`).getUTCDay())
    }
  })
  it('stays right when more days are asked for than are kept', () => {
    let d = '1900-01-01'
    for (let i = 0; i < 60_000; i++) d = addDays(d, 1)
    expect(d).toBe(new Date(Date.UTC(1900, 0, 1) + 60_000 * DAY).toISOString().slice(0, 10))
    expect(startOfWeek('2026-12-31')).toBe('2026-12-28')
  })
})

describe('timeStrInTz', () => {
  it('reads a clock in the person’s own time zone, and midnight as 00:00', () => {
    const ms = Date.parse('2026-12-16T04:00:00Z')
    expect(timeStrInTz(ms, 'Asia/Kolkata')).toBe('09:30')
    expect(timeStrInTz('2026-12-16T04:00:00Z', 'UTC')).toBe('04:00')
    expect(timeStrInTz(Date.parse('2026-12-15T18:30:00Z'), 'Asia/Kolkata')).toBe('00:00')
  })
})

describe('fmtMl', () => {
  it('writes millilitres with separators, and nothing recorded as 0', () => {
    expect([2400, 249.6, 0, null, undefined].map(fmtMl)).toEqual(['2,400 ml', '250 ml', '0 ml', '0 ml', '0 ml'])
  })
})

describe('formatNumber', () => {
  it('writes what toLocaleString writes', () => {
    for (const n of [0, 7, 1234.5678, 125000, -98765.4, 1e9]) {
      expect(formatNumber(n)).toBe(n.toLocaleString('en-IN'))
      expect(formatNumber(n, { maximumFractionDigits: 1 })).toBe(n.toLocaleString('en-IN', { maximumFractionDigits: 1 }))
      expect(formatNumber(n, { useGrouping: false }, 'en-US')).toBe(n.toLocaleString('en-US', { useGrouping: false }))
    }
    expect(formatNumber(125000)).toBe('1,25,000')
  })
  it('groups a whole number itself, exactly as Intl would', () => {
    const intl = new Intl.NumberFormat('en-IN')
    const at = [1, 9, 10, 99, 100, 999, 1000, 9999, 10000, 99999, 100000, 999999, 1e6, 9999999, 1e7, 123456789, 1e12, Number.MAX_SAFE_INTEGER]
    for (const n of [...at, ...at.map((x) => -x), ...Array.from({ length: 500 }, (_, i) => i * 7919 - 1e6)]) expect(formatNumber(n)).toBe(intl.format(n))
    expect(formatNumber(-0)).toBe('0') // Intl writes "-0"
  })
})

describe('putting rows in order and in groups', () => {
  it('compareText: dates, times and timestamps in time order, with nothing before something', () => {
    expect(['2026-12-31', '9999', '2026-01-05', ''].sort(compareText)).toEqual(['', '2026-01-05', '2026-12-31', '9999'])
    expect(compareText('07:30', '07:30')).toBe(0)
  })
  it('compareNames: the alphabet a person reads, not the order of the letters’ numbers', () => {
    const names = ['zebra', 'Äpfel', 'apple', 'Banana', 'éclair', 'Date']
    expect([...names].sort(compareNames)).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    expect([...names].sort(compareNames)).toEqual(['Äpfel', 'apple', 'Banana', 'Date', 'éclair', 'zebra'].sort((a, b) => a.localeCompare(b)))
  })
  it('groupBy keeps the order within a group and leaves out rows without a key', () => {
    const rows = [{ k: 'a', n: 1 }, { k: 'b', n: 2 }, { k: null, n: 3 }, { k: 'a', n: 4 }, { k: undefined, n: 5 }]
    expect([...groupBy(rows, (r) => r.k)]).toEqual([['a', [rows[0], rows[3]]], ['b', [rows[1]]]])
  })
})
