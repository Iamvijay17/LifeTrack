import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { buildThenNow } from '@lifetrack/core/thenNow'
import { testFontBytes } from './pdfFonts'
import { thenNowFilename, thenNowToCsv, thenNowToPdf } from '@/features/thennow/exports'
import { changeOf, formatValue } from '@/features/thennow/format'
import { formatMoney } from '@/lib/money'

const TODAY = '2026-11-18' // a Wednesday
const mocks = vi.hoisted(() => ({ rows: {}, closed: [], error: null, refetch: vi.fn(), download: vi.fn() }))
vi.mock('@/hooks/store', () => ({
  useTable: (t) => ({ rows: mocks.rows[t] ?? [], loading: false, error: null, refetch: () => {} }),
  useTables: (...ts) => ({
    data: Object.fromEntries(ts.map((t) => [t, mocks.rows[t] ?? []])),
    loading: false,
    error: mocks.error,
    refetch: mocks.refetch,
  }),
}))
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ settings: { currency: 'INR', timezone: 'Asia/Kolkata', week_starts_on: 1, workout_plan: {} } }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => TODAY }))
vi.mock('@/features/security/useModuleLocks', () => ({
  useModuleLocks: () => ({ closed: mocks.closed, isLocked: (m) => mocks.closed.includes(m), unlock: () => {} }),
}))
vi.mock('@/services/csv', async (orig) => ({ ...(await orig()), download: mocks.download }))
vi.mock('@/services/auditLog', () => ({ logAudit: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('recharts', async (orig) => {
  const R = await orig()
  return { ...R, ResponsiveContainer: ({ children }) => <div data-testid="chart">{children}</div> } // jsdom has no layout
})

import ThenNowPage from '@/features/thennow/ThenNowPage'

const money = (p) => formatMoney(p, 'INR')
const study = (id, date, min, topic = 'tA') => ({
  id,
  session_date: date,
  status: 'completed',
  duration_seconds: min * 60,
  problems_solved: 1,
  topic_id: topic,
})
const seed = () => ({
  learning_topics: [{ id: 'tA', name: 'Graphs' }],
  study_sessions: [study('a', '2026-10-05', 60), study('b', '2026-11-05', 120)],
  transactions: [
    { id: 't1', txn_date: '2026-10-06', type: 'expense', amount_paise: 100000, category: 'Food' },
    { id: 't2', txn_date: '2026-11-06', type: 'expense', amount_paise: 300000, category: 'Rent' },
    { id: 't3', txn_date: '2026-11-07', type: 'income', amount_paise: 5000000, category: 'Salary' },
  ],
  // One workout in September, none in October (a real zero), one in November: the change is "new", not a percentage.
  workouts: [
    { id: 'w0', workout_date: '2026-09-20', status: 'completed', duration_minutes: 30, kind: 'strength' },
    { id: 'w1', workout_date: '2026-11-04', status: 'completed', duration_minutes: 45, kind: 'strength' },
  ],
  // Health logging starts in November: last month has nothing to compare with.
  health_logs: [{ id: 'hl', log_date: '2026-11-10', sleep_minutes: 420, steps: 5000, water_ml: 2000, weight_kg: null, energy_level: null }],
})
const renderPage = (url = '/then-now') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <ThenNowPage />
    </MemoryRouter>,
  )
const card = (key) => screen.getByTestId(`metric-${key}`)

beforeEach(() => {
  mocks.rows = {}
  mocks.closed = []
  mocks.error = null
  mocks.download.mockClear()
  mocks.refetch.mockClear()
})

describe('Then vs Now page', () => {
  it('an empty account explains itself and offers no exports', () => {
    renderPage()
    expect(screen.getByText('Nothing to compare yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /PDF/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /CSV/ })).toBeDisabled()
  })

  it('a load error offers a retry', async () => {
    mocks.error = 'boom'
    renderPage()
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('shows both periods with exact dates and says a running period is compared like for like', () => {
    mocks.rows = seed()
    renderPage()
    expect(screen.getByTestId('now-dates')).toHaveTextContent('1 Nov 2026 – 18 Nov 2026')
    expect(screen.getByTestId('then-dates')).toHaveTextContent('1 Oct 2026 – 18 Oct 2026')
    expect(screen.getByTestId('partial-note')).toHaveTextContent('same 18 days')
    expect(screen.getByTestId('preset-label')).toHaveTextContent('This month vs last month')
  })

  it('compares real figures: study time doubled, spending rose (worse), with a word as well as a colour', () => {
    mocks.rows = seed()
    renderPage()
    const s = card('studyMinutes')
    expect(within(s).getByText('2h')).toBeInTheDocument()
    expect(within(s).getByTestId('change-badge')).toHaveTextContent('+100%')
    expect(within(s).getByTestId('change-badge')).toHaveTextContent('Better')
    const e = card('expense')
    expect(within(e).getByTestId('change-badge')).toHaveAttribute('data-verdict', 'worse')
    expect(within(e).getByTestId('change-badge')).toHaveTextContent('Worse')
    expect(screen.getByTestId('summary-better')).toBeInTheDocument()
    expect(screen.getByTestId('trend-finance')).toHaveTextContent(/declining|mixed|improving/i)
  })

  it('a change from zero says "New", never a percentage', () => {
    mocks.rows = seed()
    renderPage()
    const w = card('workouts')
    expect(within(w).getByTestId('change-badge')).toHaveTextContent('New: 1')
    expect(within(w).getByTestId('change-badge')).not.toHaveTextContent('%')
    // income was recorded this month and nothing last month, with a finance record in both
    expect(within(card('income')).getByTestId('change-badge')).toHaveTextContent(/New:/)
    expect(within(card('income')).getByTestId('change-badge')).not.toHaveTextContent('%')
  })

  it('an unavailable figure shows a dash and its reason, not a zero', () => {
    mocks.rows = seed()
    renderPage()
    const sleep = card('sleep')
    expect(sleep).toHaveAttribute('data-verdict', 'unavailable')
    expect(within(sleep).getByTestId('unavailable-reason')).toHaveTextContent(/nothing recorded before 10 Nov 2026/i)
    expect(within(sleep).getByLabelText('no data')).toHaveTextContent('—')
    // a module never used at all
    expect(within(card('timeTracked')).getByTestId('unavailable-reason')).toHaveTextContent('Nothing recorded yet.')
  })

  it('neutral metrics are never called better or worse', () => {
    mocks.rows = {
      ...seed(),
      health_logs: [
        { id: 'a', log_date: '2026-10-05', weight_kg: 80, sleep_minutes: null },
        { id: 'b', log_date: '2026-11-05', weight_kg: 78, sleep_minutes: null },
      ],
    }
    renderPage()
    const w = card('weightAvg')
    expect(w).toHaveAttribute('data-verdict', 'changed')
    expect(within(w).getByTestId('change-badge')).not.toHaveTextContent(/better|worse/i)
    expect(within(w).getByText('Neither direction is better or worse.')).toBeInTheDocument()
  })

  it('switching the preset changes both periods and the label', async () => {
    mocks.rows = seed()
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('tab', { name: 'Week' }))
    expect(screen.getByTestId('preset-label')).toHaveTextContent('This week vs last week')
    expect(screen.getByTestId('now-dates')).toHaveTextContent('16 Nov 2026 – 18 Nov 2026')
    expect(screen.getByTestId('then-dates')).toHaveTextContent('9 Nov 2026 – 11 Nov 2026')
    await user.click(screen.getByRole('tab', { name: 'Day' }))
    expect(screen.getByTestId('now-dates')).toHaveTextContent('Wed 18 Nov 2026')
    expect(screen.getByTestId('then-dates')).toHaveTextContent('Tue 17 Nov 2026')
    expect(screen.queryByTestId('partial-note')).toBeNull()
  })

  it('opens on the preset in the address and takes a custom range', async () => {
    mocks.rows = seed()
    const user = userEvent.setup()
    renderPage('/then-now?preset=custom')
    expect(screen.getByTestId('preset-label')).toHaveTextContent('Custom range')
    expect(screen.getByLabelText('From')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '6 months' }))
    expect(screen.queryByLabelText('From')).toBeNull()
  })

  it('charts a chosen metric and shows its category tables and drill-down links', async () => {
    mocks.rows = seed()
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByRole('img', { name: /Study time: This month|Study time: Last month/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Chart Expenses' }))
    expect(screen.getByRole('img', { name: /Expenses: Last month .*This month/ })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Six months' }))
    expect(screen.getByRole('img', { name: /Expenses, last 6 months/ })).toBeInTheDocument()
    const spend = screen.getByTestId('breakdown-spending')
    expect(within(spend).getByRole('rowheader', { name: 'Food' })).toBeInTheDocument()
    expect(within(spend).getByRole('rowheader', { name: 'Rent' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Open Finance/ })).toHaveAttribute('href', '/finance')
    expect(screen.getByRole('link', { name: /Open Career & Learning/ })).toHaveAttribute('href', '/learning')
  })

  it('a locked module shows no figures', () => {
    mocks.rows = seed()
    mocks.closed = ['finance']
    renderPage()
    expect(screen.getByTestId('locked-finance')).toBeInTheDocument()
    expect(screen.queryByTestId('metric-expense')).toBeNull()
    expect(screen.queryByTestId('breakdown-spending')).toBeNull()
  })

  it('exports a CSV with blanks for no data and no percentage against zero', async () => {
    mocks.rows = seed()
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: /CSV/ }))
    expect(mocks.download).toHaveBeenCalledTimes(1)
    const [name, csv] = mocks.download.mock.calls[0]
    expect(name).toBe('lifetrack-then-vs-now-month-2026-11-01_to_2026-11-30.csv')
    expect(csv).toMatch(/Gym & Fitness,Workout sessions,count,0,1,1,,"Better \(new, was zero\)",/)
    expect(csv).toMatch(/Sleep & Health,Average sleep,minutes,,420,,,Not available,"Nothing recorded before 10 Nov 2026/)
  })
})

describe('formatters and exports', () => {
  const raw = {
    ...Object.fromEntries(
      [
        'habits',
        'habit_logs',
        'habit_pauses',
        'focus_sessions',
        'goals',
        'milestones',
        'job_applications',
        'application_history',
        'interview_events',
        'exercise_logs',
        'tasks',
        'budgets',
        'time_entries',
        'time_categories',
      ].map((t) => [t, []]),
    ),
    ...seed(),
  }
  const result = buildThenNow(raw, { preset: 'month', today: TODAY, tz: 'Asia/Kolkata', nowMs: Date.parse('2026-11-18T10:00:00Z') })
  it('writes values for people and never shows missing data as zero', () => {
    expect(formatValue('minutes', null, money)).toBe('—')
    expect(formatValue('count', 0, money)).toBe('0')
    expect(formatValue('rate', 0.256, money)).toBe('26%')
    expect(formatValue('ml', 2500, money)).toBe('2.5 L')
    expect(formatValue('kg', -1.2, money)).toBe('−1.2 kg')
    expect(formatValue('score', 4, money)).toBe('4 / 5')
  })
  it('describes a change without a percentage against zero', () => {
    expect(changeOf({ verdict: 'better', kind: 'count', fromZero: true, cur: 3, diff: 3, pct: null }, money).text).toBe('New: 3')
    expect(changeOf({ verdict: 'changed', kind: 'kg', signed: true, fromZero: true, cur: 1.2, diff: 1.2, pct: null }, money).text).toBe(
      '+1.2 kg',
    )
    expect(changeOf({ verdict: 'unavailable' }, money).text).toBe('Not available')
  })
  it('builds a PDF and a filename', async () => {
    const bytes = await thenNowToPdf(result, { money }, { fontBytes: testFontBytes() })
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 8))).toBe('%PDF-1.7')
    expect(thenNowFilename(result, 'pdf')).toBe('lifetrack-then-vs-now-month-2026-11-01_to_2026-11-30.pdf')
  })
  it('leaves the figures of a locked module out of the CSV', () => {
    const csv = thenNowToCsv(result, { hidden: (m) => m.group === 'finance' })
    expect(csv).not.toContain('Expenses')
    expect(csv).toContain('Study time')
  })
})
