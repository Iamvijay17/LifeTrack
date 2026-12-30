// The phone's Food & Nutrition with the real store: what has been entered is not lost to a slow connection, another device or a second tap, and a save sends
// only what was changed. (The kit is savesKit.tsx.)
import { fireEvent, screen, waitFor } from '@testing-library/react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { Alert } from 'react-native'
import { elsewhere, loseAnswer, server } from '@lifetrack/data/testing/tableServer'
import { TODAY, YESTERDAY, endClean, open, row, slow, tap, type, value } from './savesKit'
import Nutrition from '../app/(app)/module/nutrition'
import { GoalsForm } from '../src/features/nutrition/GoalsForm'
import { WaterCard } from '../src/features/nutrition/WaterCard'

afterEach(endClean)
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation
const page = () => <Nutrition />
/** What the person does while the next save is on its way. fireEvent cannot be used inside another one, so the handlers are called. */
const meanwhile = (act: () => void) => { server.during = act }
const press = (el: any) => { el.props.onClick({ stopPropagation() {}, nativeEvent: {} }) }
const chip = (label: string) => screen.getByRole('button', { name: label })
const logFood = async () => fireEvent.press((await screen.findAllByRole('button', { name: 'Log food' }))[0]!)

it('targets: a new one keeps the others, and the water goal, as another device left them', async () => {
  const stored = { nutrition_settings: [{ calorie_goal: 2000, protein_goal_g: 80, carbs_goal_g: 250, fat_goal_g: 60, fiber_goal_g: 30 }], user_settings: [{ water_goal_ml: 3000 }] }
  await open(stored, 'nutrition_settings', (rows) => <GoalsForm visible settingsRow={rows[0]} onClose={() => {}} />, 'Calories (kcal)')
  elsewhere('nutrition_settings', { protein_goal_g: 95 })
  elsewhere('user_settings', { water_goal_ml: 3500 })
  await type('Calories (kcal)', '1800')
  await tap('Save targets')
  await waitFor(() => expect(row('nutrition_settings').calorie_goal).toBe(1800))
  expect(server.sent).toEqual([['nutrition_settings', { calorie_goal: 1800 }]])
})

describe('favourite foods', () => {
  const kept = () => row('nutrition_settings').favorite_foods
  const star = (name: string) => screen.getByLabelText(`Add ${name} to favourites`)
  const foods = async () => {
    await open({ nutrition_settings: [{ calorie_goal: 2000, favorite_foods: [] }] }, null, page)
    await fireEvent.press(await screen.findByText('Foods'))
    await type('Search foods', 'idli')
  }
  it('two stars one after the other are both kept', async () => {
    await foods()
    meanwhile(() => press(star('Rava idli')))
    await fireEvent.press(star('Idli'))
    await waitFor(() => expect(kept()).toEqual(['starter:idli', 'starter:rava-idli']))
  })
  it('a star keeps the one another device added', async () => {
    await foods()
    elsewhere('nutrition_settings', { favorite_foods: ['starter:dal'] })
    await fireEvent.press(star('Idli'))
    await waitFor(() => expect(kept()).toEqual(['starter:dal', 'starter:idli']))
  })
})

it('quick add: a second food tapped while the first is being saved is logged too, the same one twice is not', async () => {
  const eaten = (name: string) => ({ name, log_date: YESTERDAY, meal_type: 'lunch', kcal: 100, base_key: name.toLowerCase() })
  await open({ food_logs: [eaten('Idli'), eaten('Dosa')] }, null, page)
  await screen.findByText('Idli · 100')
  meanwhile(() => { press(chip('Idli · 100')); press(chip('Dosa · 100')) })
  await fireEvent.press(chip('Idli · 100'))
  await waitFor(() => expect(server.rows.food_logs.slice(2).map((l: any) => l.name).sort()).toEqual(['Dosa', 'Idli']))
})

describe('the food picker', () => {
  const add = () => fireEvent.press(screen.getByRole('button', { name: /^Add to / }))
  it('your own numbers for a food are logged, also when the screen was still loading', async () => {
    const go = slow('reads')
    await open({ foods: [{ base_key: 'idli', name: 'Idli', kcal: 99, category: 'South Indian' }] }, null, page)
    await logFood()
    if (!screen.queryByLabelText('Search foods')) await go()
    await type(await screen.findByLabelText('Search foods') && 'Search foods', 'idli')
    await fireEvent.press(screen.getByLabelText(/^Idli, /))
    await add()
    await waitFor(() => expect(server.rows.food_logs).toHaveLength(1))
    await go()
    expect(row('food_logs').kcal).toBe(99)
  })
  it('a food whose answer got lost, added again, is logged once, as it was added last', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    await open({}, null, page, 'Previous day')
    await logFood()
    await type('Search foods', 'idli')
    await fireEvent.press(screen.getByLabelText(/^Rava idli, /))
    loseAnswer()
    await add()
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(/reach the server/)))
    expect(server.rows.food_logs).toHaveLength(1) // it did arrive
    await type('Quantity', '3')
    await add()
    await waitFor(() => expect(screen.queryByLabelText('Quantity')).toBeNull())
    expect(server.rows.food_logs!.map((f) => f.quantity)).toEqual([3])
    alert.mockRestore()
  })
  it('a food chosen while the last one is being saved stays on screen', async () => {
    await open({}, null, page, 'Previous day')
    await logFood()
    await type('Search foods', 'idli')
    await fireEvent.press(screen.getByLabelText(/^Rava idli, /))
    meanwhile(() => press(screen.getByLabelText('Back to results')))
    await add()
    await waitFor(() => expect(server.rows.food_logs).toHaveLength(1))
    expect(value('Search foods')).toBe('idli')
  })
})

it('water: an amount typed while the last one is being saved stays', async () => {
  const day = { entries: [], total: 0, other: 0, logged: 0, last: null }
  await open({}, null, () => <WaterCard day={day} goal={3000} date={TODAY} nowTime={() => '09:00'} isToday />)
  await fireEvent.press(screen.getByText('Custom'))
  await type('Custom amount (ml)', '300')
  meanwhile(() => screen.getByLabelText('Custom amount (ml)').props.onChangeText('450'))
  await tap('Add')
  await waitFor(() => expect(server.rows.water_logs).toHaveLength(1))
  expect(value('Custom amount (ml)')).toBe('450')
})
