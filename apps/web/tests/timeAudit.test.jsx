import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { entryFromLocal } from '@lifetrack/core/timeAudit'

const mocks = vi.hoisted(() => ({
  tables: {},
  saveTimeEntry: vi.fn(),
  deleteTimeEntry: vi.fn(),
  startTimer: vi.fn(),
  stopTimer: vi.fn(),
  saveCategory: vi.fn(),
  archiveCategory: vi.fn(),
  deleteCategory: vi.fn(),
  remove: vi.fn(),
  confirm: vi.fn(),
  download: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('@/services/api', () => ({
  saveTimeEntry: mocks.saveTimeEntry,
  deleteTimeEntry: mocks.deleteTimeEntry,
  startTimer: mocks.startTimer,
  stopTimer: mocks.stopTimer,
  saveCategory: mocks.saveCategory,
  archiveCategory: mocks.archiveCategory,
  deleteCategory: mocks.deleteCategory,
}))
vi.mock('@/hooks/store', () => {
  const rows = (t) => mocks.tables[t] ?? []
  return {
    useTable: (t) => ({ rows: rows(t), loading: false, error: null, refetch: () => {} }),
    useTables: (...ts) => ({ data: Object.fromEntries(ts.map((t) => [t, rows(t)])), loading: false, error: null, refetch: () => {} }),
    remove: (...a) => mocks.remove(...a),
    upsert: vi.fn(),
  }
})
vi.mock('@/components/shared/Confirm', () => ({ useConfirm: () => mocks.confirm }))
vi.mock('@/services/csv', async (orig) => ({ ...(await orig()), download: mocks.download }))
vi.mock('@/services/auditLog', () => ({ logAudit: vi.fn() }))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('recharts', async (orig) => {
  const R = await orig()
  return { ...R, ResponsiveContainer: ({ children }) => <div data-testid="chart">{children}</div> } // jsdom has no layout
})

import TimeAuditPage from '@/features/time/TimeAuditPage'
import { EntryDialog } from '@/features/time/EntryDialog'
import { logCsv, summaryCsv, timePdfSpec } from '@/features/time/exports'
import { rangeSummary } from '@lifetrack/core/timeAudit'

const TZ = 'Asia/Kolkata'
const NOW = new Date('2026-12-15T06:30:00Z') // 12:00 in Kolkata, a Tuesday
const TODAY = '2026-12-15'
let n = 0
const E = (date, from, to, category = 'work', extra = {}) => ({
  id: `e${++n}`,
  category,
  custom_category_id: null,
  ...entryFromLocal({ date, startTime: from, endTime: to }, TZ),
  note: '',
  source: 'manual',
  ...extra,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  Object.values(mocks).forEach((m) => m?.mockReset?.())
  mocks.toast.success = vi.fn()
  mocks.toast.error = vi.fn()
  n = 0
  mocks.tables = { time_entries: [], time_categories: [], user_settings: [{ timezone: TZ, week_starts_on: 1 }] }
  mocks.confirm.mockResolvedValue(true)
  mocks.startTimer.mockResolvedValue({ id: 'r1' })
  mocks.stopTimer.mockResolvedValue({ id: 'r1', end_at: NOW.toISOString() })
})
afterEach(() => vi.useRealTimers())

const page = (url = '/time') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <TimeAuditPage />
    </MemoryRouter>,
  )
const tiles = () => within(screen.getByTestId('time-day-tiles'))
const seed = () => {
  mocks.tables.time_entries = [
    E('2026-12-15', '09:00', '10:30', 'work', { note: 'Standup' }),
    E('2026-12-15', '11:00', '11:30', 'learning'),
    E('2026-12-14', '09:00', '11:00', 'work'),
    E('2026-12-14', '22:00', '23:00', 'sleep'),
  ]
}

describe('the Day tab', () => {
  it('invites the first entry and shows figures as a dash, never as zero, when nothing is logged', () => {
    page()
    expect(screen.getByText('Nothing logged yet today')).toBeInTheDocument()
    expect(tiles().getByText('Productive').parentElement).toHaveTextContent('—')
    expect(screen.queryByTestId('time-day-list')).not.toBeInTheDocument()
  })

  it('shows tracked, productive, and untracked time separately, with logged blocks and hatched gaps on the 24-hour bar', () => {
    seed()
    page()
    expect(tiles().getByText('Tracked').parentElement).toHaveTextContent('2h') // 1h30 + 30m
    expect(tiles().getByText('Productive').parentElement).toHaveTextContent('2h')
    expect(tiles().getByText('Not logged').parentElement).toHaveTextContent('10h') // 12 hours so far, 2 logged
    expect(tiles().getByText('Left today').parentElement).toHaveTextContent('12h')
    const bar = screen.getByTestId('time-timeline')
    expect(bar.querySelectorAll('[data-kind="entry"]')).toHaveLength(2)
    expect(bar.querySelectorAll('[data-kind="untracked"]').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Standup')).toBeInTheDocument()
    expect(screen.getAllByText(/Not logged ·/).length).toBeGreaterThan(0)
  })

  it('splits a block that crosses midnight between the two days', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.tables.time_entries = [E('2026-12-14', '23:00', '01:00', 'sleep')]
    page()
    expect(tiles().getByText('Sleep').parentElement).toHaveTextContent('1h') // today's share
    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    expect(tiles().getByText('Sleep').parentElement).toHaveTextContent('1h') // yesterday's share
    expect(screen.getByText('Continues tomorrow')).toBeInTheDocument()
  })

  it('offers to log a gap with its times prefilled', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    seed()
    page()
    const gap = screen.getAllByText(/Not logged ·/)[0].closest('li')
    await user.click(within(gap).getByRole('button', { name: /Log this time/ }))
    expect(await screen.findByRole('dialog', { name: 'Add time' })).toBeInTheDocument()
  })

  it('deletes an entry after asking', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    seed()
    page()
    await user.click(screen.getByRole('button', { name: /Delete Work 09:00 – 10:30/ }))
    expect(mocks.confirm).toHaveBeenCalled()
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('time_entries', 'e1'))
  })
})

describe('the timer', () => {
  it('starts a timer for the chosen category', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    page()
    await user.click(screen.getByRole('button', { name: /Start/ }))
    expect(mocks.startTimer).toHaveBeenCalledWith({ category: 'work', custom_category_id: null, note: '' })
  })
  it('shows a running timer and stops it', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.tables.time_entries = [
      {
        id: 'r1',
        category: 'work',
        custom_category_id: null,
        start_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
        end_at: null,
        note: '',
        source: 'timer',
      },
    ]
    page()
    expect(screen.getByRole('timer')).toHaveTextContent('5:00')
    expect(screen.getByText(/is running/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Stop/ }))
    expect(mocks.stopTimer).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
  })
})

describe('the entry form', () => {
  const dialog = (props = {}) => {
    const range = { start_at: new Date('2026-12-15T03:30:00Z').toISOString(), end_at: new Date('2026-12-15T04:30:00Z').toISOString() } // 09:00 to 10:00
    return render(
      <EntryDialog
        open
        onOpenChange={() => {}}
        entry={null}
        range={range}
        date={TODAY}
        options={[{ value: 'work', label: 'Work' }]}
        tz={TZ}
        nowMs={NOW.getTime()}
        {...props}
      />,
    )
  }
  it('explains a clash and shortens to the free time only when asked', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    const clash = Object.assign(new Error('That time is already logged as Work (09:00 to 10:00).'), {
      code: '23P01',
      overlaps: [{ id: 'x' }],
      fit: { start_at: '2026-12-15T04:30:00.000Z', end_at: '2026-12-15T05:00:00.000Z' },
    })
    mocks.saveTimeEntry.mockRejectedValueOnce(clash).mockResolvedValueOnce({ id: 'new' })
    dialog()
    await user.click(screen.getByRole('button', { name: 'Log time' }))
    const alert = await screen.findByTestId('time-clash')
    expect(alert).toHaveTextContent('already logged as Work')
    expect(mocks.saveTimeEntry).toHaveBeenCalledTimes(1)
    expect(mocks.saveTimeEntry.mock.calls[0][2]).toMatchObject({ fit: false, tz: TZ })
    await user.click(within(alert).getByRole('button', { name: /Shorten to the free time/ }))
    await waitFor(() => expect(mocks.saveTimeEntry).toHaveBeenCalledTimes(2))
    expect(mocks.saveTimeEntry.mock.calls[1][2]).toMatchObject({ fit: true })
  })
  it('says so when none of the time is free', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.saveTimeEntry.mockRejectedValueOnce(Object.assign(new Error('Taken.'), { code: '23P01', overlaps: [{ id: 'x' }], fit: null }))
    dialog()
    await user.click(screen.getByRole('button', { name: 'Log time' }))
    expect(await screen.findByText(/None of that time is free/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Shorten/ })).not.toBeInTheDocument()
  })
  it('sends the block as instants with the chosen category', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.saveTimeEntry.mockResolvedValueOnce({ id: 'new' })
    dialog()
    await user.click(screen.getByRole('button', { name: 'Log time' }))
    await waitFor(() => expect(mocks.saveTimeEntry).toHaveBeenCalled())
    expect(mocks.saveTimeEntry.mock.calls[0][1]).toEqual({
      category: 'work',
      custom_category_id: null,
      note: '',
      start_at: '2026-12-15T03:30:00.000Z',
      end_at: '2026-12-15T04:30:00.000Z',
    })
  })
})

describe('regressions: what the form saves', () => {
  const options = [{ value: 'work', label: 'Work' }]
  const form = (props) =>
    render(
      <EntryDialog
        open
        onOpenChange={() => {}}
        entry={null}
        range={null}
        date={TODAY}
        options={options}
        tz={TZ}
        nowMs={NOW.getTime()}
        {...props}
      />,
    )
  const saved = () => mocks.saveTimeEntry.mock.calls[0][1]

  it("editing only the note keeps a timer entry's seconds, and a 35 second block does not read as crossing midnight", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.saveTimeEntry.mockResolvedValueOnce({ id: 'e1' })
    const entry = {
      id: 'e1',
      category: 'work',
      custom_category_id: null,
      start_at: '2026-12-14T04:30:05.000Z',
      end_at: '2026-12-14T04:30:40.000Z',
      note: '',
    }
    form({ entry, date: '2026-12-14' })
    expect(screen.queryByText(/crosses midnight/)).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox'), 'x')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mocks.saveTimeEntry).toHaveBeenCalled())
    expect(saved()).toMatchObject({ note: 'x', start_at: entry.start_at, end_at: entry.end_at })
  })
  it('"Log this time" saves exactly the gap between timer entries', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.saveTimeEntry.mockResolvedValueOnce({ id: 'new' })
    mocks.tables.time_entries = [
      E('2026-12-15', '09:00', '10:00', 'work', { end_at: '2026-12-15T04:30:20.000Z' }),
      E('2026-12-15', '11:00', '11:30', 'work', { start_at: '2026-12-15T05:30:40.000Z' }),
    ]
    page()
    const gap = screen.getAllByText(/Not logged ·/)[1].closest('li')
    await user.click(within(gap).getByRole('button', { name: /Log this time/ }))
    await user.click(await screen.findByRole('button', { name: 'Log time' }))
    await waitFor(() => expect(mocks.saveTimeEntry).toHaveBeenCalled())
    expect(saved()).toMatchObject({ start_at: '2026-12-15T04:30:20.000Z', end_at: '2026-12-15T05:30:40.000Z' })
  })
  it('"Add time" just after midnight offers the hour that has passed, starting yesterday', async () => {
    const user = userEvent.setup({ advanceTimers: () => {} })
    mocks.saveTimeEntry.mockResolvedValueOnce({ id: 'new' })
    const now = Date.parse('2026-12-15T18:50:00Z') // 16 December 00:20 in Kolkata
    form({ date: '2026-12-16', nowMs: now })
    await user.click(screen.getByRole('button', { name: 'Log time' }))
    await waitFor(() => expect(mocks.saveTimeEntry).toHaveBeenCalled())
    expect(saved()).toMatchObject({ start_at: '2026-12-15T17:50:00.000Z', end_at: '2026-12-15T18:50:00.000Z' })
  })
})

describe('Week, Month and Compare', () => {
  it('draws the week with a day that has no entries left out, not shown as zero', async () => {
    seed()
    page('/time?tab=week')
    expect(await screen.findByText('2 of 2 days logged')).toBeInTheDocument()
    expect(screen.getAllByTestId('chart').length).toBeGreaterThan(0)
  })
  it('compares today with yesterday and marks a side with nothing as not available', async () => {
    seed()
    const user = userEvent.setup({ advanceTimers: () => {} })
    page('/time?tab=compare')
    await user.click(screen.getByRole('tab', { name: 'Today vs yesterday' }))
    expect(screen.getByTestId('time-compare-note')).toHaveTextContent('Yesterday')
    expect(screen.queryByText('Nothing to compare yet')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'This month vs last month' }))
    expect(screen.getByText('Nothing to compare yet')).toBeInTheDocument() // November has no entries
    expect(screen.getAllByText('n/a').length).toBeGreaterThan(0)
  })
})

describe('exports', () => {
  it('exports the whole log as CSV', async () => {
    seed()
    const user = userEvent.setup({ advanceTimers: () => {} })
    page()
    await user.click(screen.getByRole('button', { name: /Export log/ }))
    const [name, text] = mocks.download.mock.calls[0]
    expect(name).toBe('lifetrack-time-log-2026-12-15.csv')
    expect(text.split('\r\n')[0]).toBe('Date,Start,End,Minutes,Hours,Category,Productive,Crosses midnight,Note,Source')
    expect(text.split('\r\n')).toHaveLength(5)
  })
  it('builds a CSV and a PDF spec for a range, with untracked time in its own column and a dash for days with nothing', () => {
    seed()
    const sum = rangeSummary(mocks.tables.time_entries, { from: '2026-12-13', to: '2026-12-15' }, TZ, [], {
      nowMs: NOW.getTime(),
      today: TODAY,
    })
    expect(summaryCsv(sum).split('\r\n')[1].split(',')[0]).toBe('2026-12-13')
    const spec = timePdfSpec(sum, { label: 'Week', timezone: TZ })
    const table = spec.blocks.find((b) => b.type === 'table')
    expect(table.rows[0].slice(1)).toEqual(['—', '—', '—', '—'])
    expect(spec.blocks.some((b) => b.type === 'bars')).toBe(true)
    expect(logCsv([], TZ, [], NOW.getTime())).toContain('Date,Start')
  })
})
