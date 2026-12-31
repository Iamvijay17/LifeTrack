// The phone's Food & Nutrition with daily targets missing: what was eaten is still shown, and nothing is measured against a target that is not there.
import { fireEvent, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { TODAY, YESTERDAY, endClean, open } from './savesKit'
import Nutrition from '../app/(app)/module/nutrition'

afterEach(endClean)
// The bars and numbers go on moving after the page is gone, one frame asking for the next: no more frames, and the one under way may end.
afterAll(async () => {
  globalThis.requestAnimationFrame = () => 0
  await new Promise((done) => setTimeout(done, 100))
})
const page = () => <Nutrition />
// 10 g of protein, 40 g of carbs and no fat are 40 and 160 kcal: a fifth and four fifths.
const food_logs = [
  { name: 'Idli', log_date: TODAY, meal_type: 'breakfast', kcal: 200, protein_g: 10, carbs_g: 40, fat_g: 0, fiber_g: 6 },
  { name: 'Biryani', log_date: YESTERDAY, meal_type: 'lunch', kcal: 2600, protein_g: 80, carbs_g: 300, fat_g: 120, fiber_g: 10 },
]
const targets = (values: object) => ({ nutrition_settings: [{ favorite_foods: [], ...values }] })
const bar = (name: string) => screen.getByRole('progressbar', { name }).props.accessibilityValue.now
const colorOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color

it('without any target the bars show shares and a guide, not 0 %, and targets are offered', async () => {
  await open({ food_logs }, null, page)
  await screen.findByText('kcal eaten')
  expect([bar('Protein, share of macro calories'), bar('Carbs, share of macro calories'), bar('Fat, share of macro calories'), bar('Fibre against a general guide')]).toEqual([20, 80, 0, 20])
  for (const text of ['10 g · 20%', '40 g · 80%', '6 / 30 g guide']) expect(screen.getByText(text)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Set daily targets' })).toBeTruthy()
})
it('only what has a target is measured against it', async () => {
  await open({ food_logs, ...targets({ protein_goal_g: 80, fiber_goal_g: 24 }) }, null, page)
  await screen.findByText('10 / 80 g')
  expect([bar('Protein today'), bar('Carbs, share of macro calories'), bar('Fibre today')]).toEqual([13, 80, 25])
})
it('a day is over the calorie goal, and near it, only when there is one', async () => {
  await open({ food_logs, ...targets({ calorie_goal: 2000 }) }, null, page)
  await fireEvent.press(await screen.findByText('History'))
  expect(colorOf('2600 kcal')).not.toBe(colorOf('200 kcal'))
  await fireEvent.press(screen.getByText('Insights'))
  expect(screen.getByText('Closest to your calorie goal')).toBeTruthy()
  await endClean()

  await open({ food_logs }, null, page)
  await fireEvent.press(await screen.findByText('History'))
  expect(colorOf('2600 kcal')).toBe(colorOf('200 kcal'))
  await fireEvent.press(screen.getByText('Insights'))
  expect(screen.getByText('Highest calories')).toBeTruthy()
  expect(screen.queryByText('Closest to your calorie goal')).toBeNull()
})
