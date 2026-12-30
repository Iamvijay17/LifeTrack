import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { buildReport } from '@/domain/report'
import { buildModuleBlocks } from '@/features/reports/pdf/templates'
import { insightsPdfSpec } from '@/features/insights/exports'
import { insightsToXlsx } from '@/features/insights/xlsxExport'
import { buildInsightsReport, periodFor } from '@/domain/insights'

const TODAY = '2026-11-18' // Wednesday
const SETTINGS = { currency: 'INR', timezone: 'Asia/Kolkata', week_starts_on: 1, workout_plan: {}, water_goal_ml: 3000 }
const mocks = vi.hoisted(() => ({ rows: {}, closed: [], download: vi.fn(), waterGoal: 3000 }))
vi.mock('@/hooks/store', () => ({
  useTable: (t) => ({ rows: mocks.rows[t] ?? [], loading: false, error: null, refetch: () => {} }),
  useTables: (...ts) => ({
    data: Object.fromEntries(ts.map((t) => [t, mocks.rows[t] ?? []])),
    loading: false,
    error: null,
    refetch: () => {},
  }),
}))
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({
    settings: { currency: 'INR', timezone: 'Asia/Kolkata', week_starts_on: 1, workout_plan: {}, water_goal_ml: mocks.waterGoal },
  }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => TODAY }))
vi.mock('@/features/security/useModuleLocks', () => ({
  useModuleLocks: () => ({ closed: mocks.closed, isLocked: (m) => mocks.closed.includes(m), unlock: () => {} }),
}))
vi.mock('@/services/csv', async (orig) => ({ ...(await orig()), download: mocks.download }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('recharts', async (orig) => {
  const R = await orig()
  return { ...R, ResponsiveContainer: ({ children }) => <div data-testid="chart">{children}</div> } // jsdom has no layout
})

import InsightsPage from '@/features/insights/InsightsPage'
import ReportsPage from '@/features/reports/ReportsPage'

const ate = (id, date, kcal, protein_g, meal_type = 'lunch') => ({ id, log_date: date, kcal, protein_g, meal_type, name: 'Secret snack' })
const seed = () => ({
  food_logs: [ate('a', '2026-11-16', 1950, 90), ate('b', '2026-11-17', 1000, 111, 'dinner'), ate('c', TODAY, 150, 3)],
  nutrition_settings: [{ id: 'n', calorie_goal: 2000, protein_goal_g: 100 }],
  health_logs: [{ id: 'h', log_date: '2026-11-16', water_ml: 700, sleep_minutes: 420 }],
  water_logs: [
    { id: 'w1', log_date: '2026-11-16', amount_ml: 3100 },
    { id: 'w2', log_date: '2026-11-17', amount_ml: 2100 },
  ],
  tasks: [{ id: 't', title: 'T', due_date: '2026-11-16', status: 'done' }],
})
const show = (page) => render(<MemoryRouter>{page}</MemoryRouter>)
const csvOf = async (user) => {
  await user.click(screen.getByRole('button', { name: /CSV/ }))
  return mocks.download.mock.calls.at(-1)[1]
}
const openFood = async (user) => {
  await user.click(screen.getByRole('tab', { name: 'Week' }))
  await user.click(screen.getByRole('tab', { name: 'Food' }))
}

beforeEach(() => {
  mocks.rows = seed()
  mocks.closed = []
  mocks.waterGoal = 3000
  mocks.download.mockClear()
})

describe('Reports: Food & nutrition', () => {
  const section = () => screen.getByRole('region', { name: 'Food & nutrition' })
  it('shows averages of finished logged days, days on target and water with the drinks', async () => {
    show(<ReportsPage />)
    await waitFor(() => expect(section()).toHaveTextContent('1,475 kcal')) // (1950 + 1000) / 2, today's 150 left out
    expect(section()).toHaveTextContent('3 of 3 days logged')
    expect(section()).toHaveTextContent('100.5 g')
    expect(section()).toHaveTextContent('target met: 1 of 2 days')
    expect(section()).toHaveTextContent('1 of 2 days') // calories: only the 16th is within 10%
    expect(section()).toHaveTextContent('2,600 ml') // the drinks, not the 700 ml typed
    expect(section()).toHaveTextContent('goal met: 1 of 2 days')
  })
  it('says when no target is set, and never shows 0%', () => {
    mocks.rows.nutrition_settings = []
    mocks.waterGoal = 0
    show(<ReportsPage />)
    for (const t of ['no calorie target set', 'no protein target set', 'no water goal set'])
      expect(within(section()).getByText(t)).toBeInTheDocument()
    expect(section()).not.toHaveTextContent('0%')
  })
  it('has an empty state, and blank cells in the CSV', async () => {
    mocks.rows.food_logs = []
    const user = userEvent.setup()
    show(<ReportsPage />)
    expect(screen.getByText('No food logged by the end of this period')).toBeInTheDocument()
    const csv = await csvOf(user)
    expect(csv).toMatch(/Average calories \(kcal\),\r\n/)
    expect(csv).toMatch(/^2026-11-16,.*,0,,,\r?$/m)
  })
  it('exports the numbers to CSV', async () => {
    const csv = await csvOf((show(<ReportsPage />), userEvent.setup()))
    for (const line of [
      'Days food logged,3 of 3',
      'Average calories (kcal),1475',
      'Days on calorie target,1 of 2',
      'Days water goal met,1 of 2',
    ])
      expect(csv).toContain(line)
    expect(csv).toMatch(/^2026-11-16,.*,1950,90,3100\r?$/m)
  })
  it('a locked Nutrition shows a locked card and reaches neither the page nor the CSV nor the PDF choices', async () => {
    mocks.closed = ['nutrition']
    const user = userEvent.setup()
    show(<ReportsPage />)
    expect(screen.getByTestId('locked-nutrition')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/1,475|1,950/)
    const csv = await csvOf(user)
    expect(csv).not.toMatch(/1475|1950|3100/)
    await user.click(screen.getByRole('button', { name: /Export PDF/ }))
    expect(await screen.findByRole('checkbox', { name: 'Food & Nutrition' })).not.toBeChecked()
  })
  it('a locked Health keeps its water out while food stays', async () => {
    mocks.closed = ['health']
    const user = userEvent.setup()
    show(<ReportsPage />)
    await waitFor(() => expect(section()).toHaveTextContent('1,475 kcal'))
    expect(section()).not.toHaveTextContent('2,600')
    expect(await csvOf(user)).not.toMatch(/3100|2600/)
  })
})

describe('Insights: Food tab', () => {
  it('shows the same figures as Reports', async () => {
    const user = userEvent.setup()
    show(<InsightsPage />)
    await openFood(user)
    const page = document.body
    expect(await screen.findByText('Calories by meal')).toBeInTheDocument() // the module's charts arrive after the page
    expect(page).toHaveTextContent('1,475 kcal')
    expect(page).toHaveTextContent('3 of 3 days logged')
    expect(page).toHaveTextContent('target met: 1 of 2 days')
    expect(page).toHaveTextContent('2,600 ml')
    const csv = await csvOf(user)
    expect(csv).toMatch(/Food & Nutrition,Average calories,kcal,1475,,,,unavailable/)
    expect(csv).toMatch(/Food & Nutrition,Days on calorie target,%,50,/)
    expect(csv).toContain('Lunch,2100,')
    expect(csv).toMatch(/^2026-11-17,.*,1000,111,2100\r?$/m)
  })
  it('explains no targets and no history', async () => {
    const user = userEvent.setup()
    mocks.rows.nutrition_settings = []
    const { unmount } = show(<InsightsPage />)
    await openFood(user)
    expect(screen.getByText('no calorie target set')).toBeInTheDocument()
    unmount()
    mocks.rows.food_logs = []
    show(<InsightsPage />)
    await openFood(user)
    expect(screen.getByText('No food history yet')).toBeInTheDocument()
  })
  it('a locked Nutrition is never rendered or exported', async () => {
    mocks.closed = ['nutrition']
    const user = userEvent.setup()
    show(<InsightsPage />)
    await openFood(user)
    expect(screen.getByTestId('locked-nutrition')).toBeInTheDocument()
    const csv = await csvOf(user)
    expect(csv).not.toMatch(/1475|1950|3100|Calories by meal/)
    expect(csv).toMatch(/Food & Nutrition,Average calories,kcal,,,,,unavailable/)
  })
})

describe('PDF and Excel', () => {
  const tables = ['habits', 'habit_logs', 'study_sessions', 'focus_sessions', 'learning_topics', 'goals', 'milestones', 'job_applications']
  const more = ['application_history', 'interview_events', 'workouts', 'exercise_logs', 'transactions']
  const data = (over) => ({ ...Object.fromEntries([...tables, ...more].map((t) => [t, []])), ...seed(), ...over })
  const from = '2026-11-16'
  const pdf = (d) =>
    buildModuleBlocks(
      {
        data: d,
        report: buildReport(d, from, TODAY, { today: TODAY, settings: SETTINGS, weekStartsOn: 1 }),
        from,
        to: TODAY,
        last: TODAY,
        today: TODAY,
        settings: SETTINGS,
        money: String,
      },
      ['food', 'daily'],
    )
  const insights = (d) =>
    buildInsightsReport(d, { kind: 'week', range: periodFor('week', TODAY), today: TODAY, tz: 'Asia/Kolkata', waterGoalMl: 3000 })

  it('Reports PDF has a food section with the same numbers, and skips it with no food', () => {
    const { blocks, included } = pdf(data())
    expect(included).toEqual(['Food & Nutrition', 'Day-by-day detail'])
    const kpis = Object.fromEntries(blocks.find((b) => b.type === 'kpis').items.map((x) => [x.label, x.value]))
    expect(kpis).toMatchObject({ 'Average calories': '1,475 kcal', 'Days logged': '3 of 3', 'On calorie target': '1 of 2 days' })
    expect(pdf(data({ food_logs: [] })).skipped).toContain('Food & Nutrition')
  })
  it('Insights PDF and Excel carry the food figures only when there are any', () => {
    const text = (d) => JSON.stringify(insightsPdfSpec(insights(d), { money: String }).blocks)
    expect(text(data())).toContain('1,475 kcal')
    expect(text(data())).toContain('Calories by meal')
    expect(text(data({ food_logs: [] }))).not.toContain('Calories by meal')
    const book = (d) => new TextDecoder('latin1').decode(insightsToXlsx(insights(d), { generated: TODAY }))
    expect(book(data())).toContain('Calories by meal')
    expect(book(data({ food_logs: [] }))).not.toContain('Calories by meal')
  })
})
