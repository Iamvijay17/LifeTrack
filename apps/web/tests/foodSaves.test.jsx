// Food & Nutrition with the real store: what has been entered is not lost to a slow connection, another device or a second tap. (The kit is savesKit.jsx.)
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { toast } from 'sonner'
import { elsewhere, refuse, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, YESTERDAY, click, open, row, slow, startEmpty, type } from './savesKit'
import { GoalsDialog } from '@/features/nutrition/GoalsDialog'
import NutritionPage from '@/features/nutrition/NutritionPage'
import { WaterCard } from '@/features/nutrition/WaterCard'

beforeEach(() => {
  startEmpty()
  vi.clearAllMocks()
})
const page = () => <NutritionPage />

describe('daily targets', () => {
  const TARGETS = { calorie_goal: 2000, protein_goal_g: 80, carbs_goal_g: 250, fat_goal_g: 60, fiber_goal_g: 30 }
  const stored = { nutrition_settings: [TARGETS], user_settings: [{ water_goal_ml: 3000 }] }
  const kcal = () => screen.queryByLabelText('Calories (kcal)')
  const dialog = (rows) => <GoalsDialog open onOpenChange={() => {}} settingsRow={rows[0] ?? null} />

  it('a new one keeps the others, and the water goal, as another device left them', async () => {
    await open(stored, 'nutrition_settings', dialog, 'Save')
    elsewhere('nutrition_settings', { protein_goal_g: 95 })
    elsewhere('user_settings', { water_goal_ml: 3500 })
    await type('Calories (kcal)', '1800')
    await click('Save')
    await waitFor(() => expect(row('nutrition_settings').calorie_goal).toBe(1800))
    await screen.findByRole('button', { name: 'Save' })
    expect(server.sent).toEqual([['nutrition_settings', { calorie_goal: 1800 }]])
  })
  it('the form waits for the saved ones: it never looks empty', async () => {
    const go = slow('reads')
    await open(stored, null, page)
    await click('Targets')
    expect(kcal()).toBeNull()
    await go()
    await waitFor(() => expect(kcal()).toHaveValue('2000'))
  })
  it('the first ones stay in the form when the save is refused', async () => {
    await open({}, 'nutrition_settings', dialog, 'Save')
    await type('Calories (kcal)', '1800')
    const go = slow()
    refuse()
    await click('Save')
    await go()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(kcal()).toHaveValue('1800')
  })
})

// Found by label: looking for a role among a few hundred foods takes seconds here.
describe('favourite foods', () => {
  const stored = (...favorite_foods) => ({ nutrition_settings: [{ calorie_goal: 2000, favorite_foods }] })
  const kept = () => row('nutrition_settings').favorite_foods
  const star = async (name) => userEvent.click(await screen.findByLabelText(`Add ${name} to favourites`))
  const foodsTab = async (tables) => {
    await open(tables, null, page, null, '/?tab=foods')
    await userEvent.type(await screen.findByLabelText('Search foods'), 'idli')
  }

  it('two stars one after the other are both kept', async () => {
    await foodsTab(stored())
    const go = slow()
    await star('Idli')
    await star('Rava idli')
    await go()
    await waitFor(() => expect(kept()).toEqual(['starter:idli', 'starter:rava-idli']), { timeout: 2000 })
  })
  it('a star given and taken back at once is off', async () => {
    await foodsTab(stored())
    const go = slow()
    await star('Idli')
    await userEvent.click(await screen.findByLabelText('Remove Idli from favourites'))
    await go()
    await waitFor(() => expect(server.sent).toHaveLength(2))
    expect(kept()).toEqual([])
  })
  it('a star keeps the one another device added', async () => {
    await foodsTab(stored())
    elsewhere('nutrition_settings', { favorite_foods: ['starter:dal'] })
    await star('Idli')
    await waitFor(() => expect(kept()).toEqual(['starter:dal', 'starter:idli']), { timeout: 2000 })
  })
  it('a refused star goes out again and says so', async () => {
    await foodsTab(stored('starter:dal'))
    const go = slow()
    refuse()
    await star('Idli')
    await go()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await screen.findByLabelText('Add Idli to favourites')
    expect(kept()).toEqual(['starter:dal'])
  })
})

it('quick add: a second food tapped while the first is being saved is logged too, the same one twice is not', async () => {
  const eaten = (name) => ({ name, log_date: YESTERDAY, meal_type: 'lunch', kcal: 100, base_key: name.toLowerCase() })
  await open({ food_logs: [eaten('Idli'), eaten('Dosa')] }, null, page)
  const again = async (name) => userEvent.click(await screen.findByRole('button', { name: `Add ${name} again, 100 calories` }))
  const go = slow()
  await again('Idli')
  await again('Idli')
  await again('Dosa')
  await go()
  await waitFor(() => expect(server.rows.food_logs.slice(2).map((l) => l.name)).toEqual(['Idli', 'Dosa']), { timeout: 2000 })
})

describe('the food picker', () => {
  const search = async () => userEvent.type(await screen.findByLabelText('Search foods'), 'idli')

  it('your own numbers for a food are logged, also when the page was still loading', async () => {
    const go = slow('reads')
    await open({ foods: [{ base_key: 'idli', name: 'Idli', kcal: 99, category: 'South Indian' }] }, null, page, null, '/?add=1')
    const early = screen.queryByLabelText('Search foods')
    if (!early) await go()
    await search()
    await userEvent.click(screen.getByText('Idli'))
    await click(/^Add to /)
    await waitFor(() => expect(server.rows.food_logs).toHaveLength(1))
    await go()
    expect(row('food_logs').kcal).toBe(99)
  })
  it('dishes picked while the last one is being saved are still there', async () => {
    await open({}, null, page, null, '/?add=1')
    await search()
    await userEvent.click(screen.getByText('Rava idli'))
    const go = slow()
    await click(/^Add to /)
    await userEvent.click(screen.getByLabelText('Back to results'))
    await userEvent.click(screen.getByLabelText('Select Idli'))
    await go()
    await waitFor(() => expect(server.rows.food_logs).toHaveLength(1))
    expect(screen.queryByRole('list', { name: 'Selected foods' })).toBeInTheDocument()
  })
})

it('water: an amount typed while the last one is being saved stays', async () => {
  const day = { entries: [], total: 0, other: 0, last: null }
  await open({}, null, () => <WaterCard day={day} goal={3000} date={TODAY} today={TODAY} nowTime={() => '09:00'} />, 'Custom')
  await click('Custom')
  await type('Custom amount in millilitres', '300')
  const go = slow()
  await click('Add')
  await type('Custom amount in millilitres', '450')
  await go()
  await waitFor(() => expect(server.rows.water_logs).toHaveLength(1))
  expect(screen.queryByLabelText('Custom amount in millilitres')).toHaveValue(450)
})
