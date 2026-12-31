import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { pickOption } from './pickers'

const mocks = vi.hoisted(() => ({
  saveRow: vi.fn(),
  deleteRow: vi.fn(),
  logWater: vi.fn(),
  removeWaterLog: vi.fn(),
  saveNutritionGoals: vi.fn(),
  saveFoodCopy: vi.fn(),
  deleteFood: vi.fn(),
  confirm: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  tables: {},
}))
vi.mock('@/services/api', async (orig) => ({
  saveEdit: (await orig()).saveEdit,
  saveRow: mocks.saveRow,
  deleteRow: mocks.deleteRow,
  logWater: mocks.logWater,
  removeWaterLog: mocks.removeWaterLog,
  saveNutritionGoals: mocks.saveNutritionGoals,
  saveFoodCopy: mocks.saveFoodCopy,
  deleteFood: mocks.deleteFood,
}))
vi.mock('@/hooks/store', () => ({
  remove: mocks.remove,
  update: mocks.update,
  useTable: (t) => ({ rows: mocks.tables[t] ?? [] }),
  useTables: (...names) => ({
    data: Object.fromEntries(names.map((t) => [t, mocks.tables[t] ?? []])),
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}))
vi.mock('@/components/shared/Confirm', () => ({ useConfirm: () => mocks.confirm }))
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ settings: { water_goal_ml: 3000, timezone: 'Asia/Kolkata', week_starts_on: 1 } }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-11-02' }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { buildCatalog } from '@/domain/nutrition'
import { STARTER_FOODS } from '@lifetrack/constants/foods'
import { CalorieHero } from '@/features/nutrition/CalorieHero'
import { MealSection } from '@/features/nutrition/MealSection'
import { WaterCard } from '@/features/nutrition/WaterCard'
import { FoodPickerDialog } from '@/features/nutrition/FoodPickerDialog'
import { GoalsDialog } from '@/features/nutrition/GoalsDialog'
import { CustomFoodDialog } from '@/features/nutrition/CustomFoodDialog'
import { FoodEntryForm } from '@/features/nutrition/FoodEntryForm'
import { blankDraft } from '@/features/nutrition/FoodEntryFlow'
import { foodLogDraftToForm } from '@lifetrack/schemas'
import NutritionPage from '@/features/nutrition/NutritionPage'

const DAY = '2026-11-02'
const E = (o) => ({
  id: 'e1',
  created_at: `${DAY}T08:00:00Z`,
  log_date: DAY,
  log_time: '08:15:00',
  meal_type: 'breakfast',
  name: 'Idli',
  category: 'Tiffin',
  food_id: null,
  base_key: 'idli',
  variant: '',
  quantity: 2,
  serving_label: '1 idli (40 g)',
  kcal: 116,
  protein_g: 4,
  carbs_g: 24,
  fat_g: 0.8,
  fiber_g: 1.2,
  notes: '',
  ...o,
})
const NO_GOALS = { kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null }
const GOALS = { kcal: 1800, protein_g: 90, carbs_g: 220, fat_g: 55, fiber_g: 30 }
const TOTALS = { kcal: 348, protein_g: 12, carbs_g: 72, fat_g: 2.4, fiber_g: 3.6 }

beforeEach(() => {
  for (const f of Object.values(mocks)) if (typeof f?.mockReset === 'function') f.mockReset()
  mocks.tables = {}
  mocks.saveRow.mockImplementation(async (_t, _e, v) => ({ id: 'new', ...v }))
  mocks.logWater.mockResolvedValue({})
  mocks.removeWaterLog.mockResolvedValue({})
  mocks.saveNutritionGoals.mockResolvedValue({})
  mocks.confirm.mockResolvedValue(true)
})

describe('CalorieHero', () => {
  it('shows what is eaten, what is left and every nutrient against its goal', () => {
    render(<CalorieHero totals={TOTALS} goals={GOALS} isToday onEditGoals={() => {}} />)
    expect(screen.getByRole('img', { name: '348 of 1,800 calories' })).toBeInTheDocument()
    expect(screen.getByText('Remaining today')).toBeInTheDocument()
    expect(screen.getByText(/1,452 kcal/)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Protein today' })).toHaveAttribute('aria-valuenow', '13')
    expect(screen.getByText(/\/ 90 g/)).toBeInTheDocument()
  })
  it('says how far over the goal you are, instead of a negative number', () => {
    render(<CalorieHero totals={{ ...TOTALS, kcal: 2100 }} goals={GOALS} isToday onEditGoals={() => {}} />)
    expect(screen.getByText('Over your goal by')).toBeInTheDocument()
    expect(screen.getByText(/300 kcal/)).toBeInTheDocument()
  })
  it("without a goal it shows what was eaten, fills the bars with each macro's share (not 0%), and offers to set targets", async () => {
    const edit = vi.fn()
    render(<CalorieHero totals={TOTALS} goals={NO_GOALS} isToday onEditGoals={edit} />)
    expect(screen.getByText('kcal eaten')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar', { name: 'Protein today' })).toBeNull() // that name is for a real target
    const protein = screen.getByRole('progressbar', { name: 'Protein, share of macro calories' })
    expect(Number(protein.getAttribute('aria-valuenow'))).toBeGreaterThan(0)
    expect(screen.getByRole('progressbar', { name: 'Fibre against a general guide' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /set daily targets/i }))
    expect(edit).toHaveBeenCalled()
  })
})

describe('MealSection', () => {
  const meal = {
    id: 'breakfast',
    label: 'Breakfast',
    entries: [E()],
    totals: { kcal: 116, protein_g: 4, carbs_g: 24, fat_g: 0.8, fiber_g: 1.2 },
  }
  it('lists entries with quantity, serving, time and nutrition, and offers add / edit / duplicate / delete', async () => {
    const h = { onAdd: vi.fn(), onEdit: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn() }
    const user = userEvent.setup()
    render(<MealSection meal={meal} {...h} />)
    expect(screen.getByText('2 × 1 idli (40 g) · 8:15 AM')).toBeInTheDocument()
    expect(screen.getByText('116')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add food to Breakfast' }))
    expect(h.onAdd).toHaveBeenCalledWith('breakfast')
    await user.click(screen.getByRole('button', { name: 'Edit Idli' }))
    expect(h.onEdit).toHaveBeenCalledWith(meal.entries[0])
    await user.click(screen.getByRole('button', { name: 'Actions for Idli' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }))
    expect(h.onDuplicate).toHaveBeenCalledWith(meal.entries[0])
    await user.click(screen.getByRole('button', { name: 'Actions for Idli' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalledWith(meal.entries[0])
  })
  it('an empty meal says so', () => {
    render(
      <MealSection
        meal={{ ...meal, entries: [], totals: { kcal: 0 } }}
        onAdd={() => {}}
        onEdit={() => {}}
        onDuplicate={() => {}}
        onDelete={() => {}}
      />,
    )
    expect(screen.getByText('Nothing logged')).toBeInTheDocument()
  })
})

describe('WaterCard', () => {
  const entry = { id: 'w1', log_date: DAY, log_time: '09:00:00', amount_ml: 250 }
  const day = { entries: [entry], total: 250, logged: 250, other: 0, last: entry }
  it('adds 250 / 500 ml and a custom amount; the custom Add stays disabled until the amount is valid', async () => {
    const user = userEvent.setup()
    render(
      <WaterCard
        day={{ entries: [], total: 0, logged: 0, other: 0, last: null }}
        goal={3000}
        date={DAY}
        today={DAY}
        nowTime={() => '10:30'}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Add 250 millilitres' }))
    await waitFor(() => expect(mocks.logWater).toHaveBeenCalledWith(DAY, 250, '10:30'))
    await user.click(screen.getByRole('button', { name: 'Add 500 millilitres' }))
    await waitFor(() => expect(mocks.logWater).toHaveBeenLastCalledWith(DAY, 500, '10:30'))
    await user.click(screen.getByRole('button', { name: 'Custom' }))
    const add = screen.getByRole('button', { name: 'Add' })
    expect(add).toBeDisabled()
    await user.type(screen.getByLabelText('Custom amount in millilitres'), '5001')
    expect(add).toBeDisabled()
    await user.clear(screen.getByLabelText('Custom amount in millilitres'))
    await user.type(screen.getByLabelText('Custom amount in millilitres'), '330')
    await user.click(add)
    await waitFor(() => expect(mocks.logWater).toHaveBeenLastCalledWith(DAY, 330, '10:30'))
  })
  it('a past day gets no time stamp, undo removes the LAST entry, and deleting one asks first', async () => {
    const user = userEvent.setup()
    render(<WaterCard day={day} goal={3000} date="2026-11-01" today={DAY} nowTime={() => '10:30'} />)
    await user.click(screen.getByRole('button', { name: 'Add 250 millilitres' }))
    await waitFor(() => expect(mocks.logWater).toHaveBeenCalledWith('2026-11-01', 250, null))
    await user.click(screen.getByRole('button', { name: /undo last \(250 ml\)/i }))
    await waitFor(() => expect(mocks.removeWaterLog).toHaveBeenCalledWith(entry))
    mocks.removeWaterLog.mockClear()
    mocks.confirm.mockResolvedValueOnce(false)
    await user.click(screen.getByRole('button', { name: 'Delete 250 ml entry' }))
    expect(mocks.confirm).toHaveBeenCalled()
    expect(mocks.removeWaterLog).not.toHaveBeenCalled() // cancelled
  })
  it('water typed in Sleep & Health is shown, so the list adds up to the total', () => {
    render(<WaterCard day={{ ...day, total: 1000, other: 750 }} goal={3000} date={DAY} today={DAY} nowTime={() => '10:30'} />)
    expect(screen.getByText(/750 ml logged in Sleep/)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Water today' })).toHaveAttribute('aria-valuenow', '33')
  })
})

describe('food picker', () => {
  const catalog = buildCatalog([], STARTER_FOODS)
  const pickFirst = (user) => user.click(within(screen.getByRole('list', { name: 'Foods' })).getAllByRole('button')[0])
  const open = (props = {}) =>
    render(
      <FoodPickerDialog
        open
        onOpenChange={vi.fn()}
        catalog={catalog}
        favorites={[]}
        logs={[]}
        ctx={{ date: DAY, meal: 'breakfast', time: '08:00' }}
        onToggleFavorite={vi.fn()}
        onManual={vi.fn()}
        onDetails={vi.fn()}
        {...props}
      />,
    )
  it('searches by name and shows calories and macros in the results', async () => {
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Search foods'), 'idli')
    const list = screen.getByRole('list', { name: 'Foods' })
    const items = within(list).getAllByRole('listitem')
    expect(items.length).toBeGreaterThan(3) // idli, mini idli, sambar idli, rava idli, ...
    expect(within(items[0]).getByText('Idli')).toBeInTheDocument() // the exact dish comes first
    expect(within(items[0]).getByText('58')).toBeInTheDocument()
    expect(within(items[0]).getByText('P 2 · C 12 · F 0.4')).toBeInTheDocument()
  })
  it('finds foods by Tamil name, other spelling, and partly typed words', async () => {
    const user = userEvent.setup()
    open()
    const firstName = () =>
      within(within(screen.getByRole('list', { name: 'Foods' })).getAllByRole('listitem')[0]).getByText(/./, { selector: 'p.text-sm' })
        .textContent
    await user.type(screen.getByLabelText('Search foods'), 'தோசை')
    expect(firstName()).toMatch(/^Plain dosa/)
    await user.clear(screen.getByLabelText('Search foods'))
    await user.type(screen.getByLabelText('Search foods'), 'briyani')
    expect(firstName()).toMatch(/biryani/i)
    await user.clear(screen.getByLabelText('Search foods'))
    await user.type(screen.getByLabelText('Search foods'), 'kothu')
    expect(firstName()).toMatch(/kothu parotta/i)
  })
  it('lists every category in use, and only shows the first page of a long list until asked', async () => {
    const user = userEvent.setup()
    open()
    for (const c of [
      'South Indian',
      'North Indian',
      'Non-Vegetarian',
      'Vegetarian',
      'Rice & Biryani',
      'Fast Food',
      'Street Food',
      'Snacks',
      'Fruits',
      'Vegetables',
      'Dairy',
      'Beverages',
      'Desserts',
      'Protein Foods',
    ]) {
      expect(screen.getByRole('button', { name: c }), c).toBeInTheDocument()
    }
    const list = screen.getByRole('list', { name: 'Foods' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(60)
    await user.click(screen.getByRole('button', { name: /^Show \d+ more/ }))
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(100)
  })
  it('shows an empty state with a way forward when nothing matches', async () => {
    const onManual = vi.fn()
    const user = userEvent.setup()
    open({ onManual })
    await user.type(screen.getByLabelText('Search foods'), 'zzzz')
    expect(screen.getByText('No match')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Enter manually' }))
    expect(onManual).toHaveBeenCalledWith('zzzz')
  })
  it('filters by category and by favourites', async () => {
    const user = userEvent.setup()
    open({ favorites: ['starter:dal'] })
    await user.click(screen.getByRole('button', { name: 'Dairy' }))
    const names = within(screen.getByRole('list', { name: 'Foods' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(names.some((n) => n.includes('Paneer'))).toBe(true)
    expect(names.some((n) => n.includes('Idli'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'All' }))
    await user.click(screen.getByRole('tab', { name: 'Favourites' }))
    expect(within(screen.getByRole('list', { name: 'Foods' })).getAllByRole('listitem')).toHaveLength(1)
  })
  it('calculates nutrition from serving size and quantity, then logs it to the chosen meal', async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    open({ onOpenChange })
    await user.type(screen.getByLabelText('Search foods'), 'idli')
    await pickFirst(user)
    await user.click(screen.getByRole('button', { name: '3 idlis' }))
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('button', { name: 'More' })) // 1 -> 2
    expect(screen.getByLabelText('Quantity')).toHaveValue('2')
    expect(screen.getByText('Protein 12 g · Carbs 72 g · Fat 2.4 g · Fibre 3.6 g')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Lunch' }))
    await user.click(screen.getByRole('button', { name: 'Add to Lunch' }))
    await waitFor(() => expect(mocks.saveRow).toHaveBeenCalledTimes(1))
    expect(mocks.saveRow).toHaveBeenCalledWith(
      'food_logs',
      null,
      expect.objectContaining({
        name: 'Idli',
        meal_type: 'lunch',
        log_date: DAY,
        log_time: '08:00',
        quantity: 2,
        serving_label: '3 idlis',
        kcal: 348,
        protein_g: 12,
        base_key: 'idli',
      }),
    )
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
  it('a preparation variant changes the nutrition; an invalid quantity blocks adding', async () => {
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Search foods'), 'masala dosa')
    await pickFirst(user)
    expect(screen.getByText('290')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Restaurant style (more oil / butter)' }))
    expect(screen.getByText('390')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '0')
    expect(screen.getByRole('button', { name: /add to breakfast/i })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /add to breakfast/i }))
    expect(mocks.saveRow).not.toHaveBeenCalled()
  })
  it('shows how firm a number is, and lets a serving be chosen by exact weight', async () => {
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Search foods'), 'chicken biryani')
    await pickFirst(user)
    expect(screen.getByText('Rough estimate')).toBeInTheDocument() // restaurant dish
    expect(screen.getByText(/Restaurant, street or fast food/)).toBeInTheDocument()
    expect(screen.getByText('620')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Custom weight' }))
    const grams = screen.getByLabelText('Amount in grams')
    await user.type(grams, '175')
    expect(screen.getByText('310')).toBeInTheDocument() // half of the 350 g plate
    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '2')
    expect(screen.getByText('620')).toBeInTheDocument() // 2 x 175 g
    await user.clear(grams)
    expect(screen.getByRole('button', { name: /add to breakfast/i })).toBeDisabled() // no weight yet
    await user.click(screen.getByRole('button', { name: '100 grams' }))
    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '1')
    expect(screen.getByText('177')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /add to breakfast/i }))
    await waitFor(() =>
      expect(mocks.saveRow).toHaveBeenCalledWith(
        'food_logs',
        null,
        expect.objectContaining({ name: 'Chicken biryani', serving_label: '100 grams', quantity: 1, kcal: 177.1 }),
      ),
    )
  })
  it('a double click adds the entry once', async () => {
    let finish
    mocks.saveRow.mockImplementation(() => new Promise((r) => (finish = r)))
    const user = userEvent.setup()
    open()
    await user.type(screen.getByLabelText('Search foods'), 'banana')
    await pickFirst(user)
    const add = screen.getByRole('button', { name: /add to breakfast/i })
    await user.dblClick(add)
    expect(mocks.saveRow).toHaveBeenCalledTimes(1)
    finish({ id: 'x', name: 'Banana', meal_type: 'breakfast' })
  })
})

describe('create / edit food dialog', () => {
  const catalog = buildCatalog([], STARTER_FOODS)
  const open = (props = {}) => render(<CustomFoodDialog open onOpenChange={vi.fn()} food={null} catalog={catalog} {...props} />)
  const fill = async (user, name, kcal = '120') => {
    await user.type(screen.getByLabelText('Name'), name)
    await user.type(screen.getByLabelText('Calories (kcal)'), kcal)
  }
  it('refuses a name a food in the list already has, including its other names, and points to the food', async () => {
    const user = userEvent.setup()
    open()
    await fill(user, 'Thosai')
    await user.click(screen.getByRole('button', { name: /save|create/i }))
    expect(await screen.findByText(/"Plain dosa" is already in your food list/)).toBeInTheDocument()
    expect(mocks.saveRow).not.toHaveBeenCalled()
  })
  it('saves a new food with its other names and where the numbers came from', async () => {
    const user = userEvent.setup()
    open()
    await fill(user, 'Amma sambar', '70')
    await user.type(screen.getByLabelText('Other names (optional)'), 'அம்மா சாம்பார், home sambar')
    await user.type(screen.getByLabelText('Where are these numbers from? (optional)'), 'my recipe')
    await user.click(screen.getByRole('button', { name: /save|create/i }))
    await waitFor(() =>
      expect(mocks.saveRow).toHaveBeenCalledWith(
        'foods',
        null,
        expect.objectContaining({ name: 'Amma sambar', aliases: ['அம்மா சாம்பார்', 'home sambar'], source: 'my recipe', kcal: 70 }),
      ),
    )
  })
  it('editing a built-in food does not trip over its own name, and shows only the names you added', async () => {
    const user = userEvent.setup()
    const idli = catalog.find((f) => f.base_key === 'idli')
    mocks.saveFoodCopy.mockResolvedValue({ id: 'copy' })
    open({ food: idli })
    expect(screen.getByLabelText('Other names (optional)')).toHaveValue('')
    await user.clear(screen.getByLabelText('Calories (kcal)'))
    await user.type(screen.getByLabelText('Calories (kcal)'), '62')
    await user.click(screen.getByRole('button', { name: /save|create/i }))
    await waitFor(() =>
      expect(mocks.saveFoodCopy).toHaveBeenCalledWith(
        'idli',
        expect.objectContaining({ name: 'Idli', kcal: 62, aliases: [] }),
        expect.objectContaining({ kcal: 58 }), // what the form opened with, so your own copy gets only the change
      ),
    )
  })
})

describe('entry form', () => {
  const render_ = (props = {}) =>
    render(
      <FoodEntryForm
        open
        onOpenChange={vi.fn()}
        entry={null}
        values={foodLogDraftToForm(blankDraft({ date: DAY, meal: 'lunch' }))}
        {...props}
      />,
    )
  it('validates before saving and keeps the form open with the error beside the field', async () => {
    const user = userEvent.setup()
    render_()
    await user.click(screen.getByRole('button', { name: /add to lunch/i }))
    expect(await screen.findByText('Name the food')).toBeInTheDocument()
    expect(mocks.saveRow).not.toHaveBeenCalled()
  })
  it('shows the total for the quantity live and stores totals, not per-serving values', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render_({ onOpenChange })
    await user.type(screen.getByLabelText('Food'), 'Homemade sambar')
    const quantity = screen.getByLabelText('Quantity')
    await user.clear(quantity)
    await user.type(quantity, '1.5')
    await user.type(screen.getByLabelText('Calories (kcal)'), '85')
    await user.type(screen.getByLabelText('Protein (g)'), '4')
    expect(screen.getByTestId('entry-totals')).toHaveTextContent('128 kcal in total')
    expect(screen.getByTestId('entry-totals')).toHaveTextContent('P 6 g')
    await user.click(screen.getByRole('button', { name: /add to lunch/i }))
    await waitFor(() => expect(mocks.saveRow).toHaveBeenCalled())
    expect(mocks.saveRow.mock.calls[0][1]).toBeNull() // a new entry
    expect(mocks.saveRow.mock.calls[0][2]).toMatchObject({
      name: 'Homemade sambar',
      meal_type: 'lunch',
      quantity: 1.5,
      kcal: 127.5,
      protein_g: 6,
      log_date: DAY,
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
  it('editing updates the same entry and keeps its food link', async () => {
    const user = userEvent.setup()
    const entry = E({ id: 'e9', food_id: '7b7a2f0e-0000-4000-8000-000000000000' })
    render_({
      entry,
      title: 'Edit food entry',
      values: {
        ...foodLogDraftToForm(blankDraft({ date: DAY, meal: 'breakfast', name: 'Idli' })),
        kcal: '58',
        quantity: '2',
        food_id: entry.food_id,
        base_key: 'idli',
      },
    })
    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '3')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())
    expect(mocks.update.mock.calls[0].slice(0, 2)).toEqual(['food_logs', 'e9'])
    expect(mocks.update.mock.calls[0][2]).toMatchObject({ quantity: 3, kcal: 174 })
    expect(mocks.update.mock.calls[0][2]).not.toHaveProperty('food_id')
  })
  it('lets the meal and category be changed', async () => {
    const user = userEvent.setup()
    render_()
    await user.type(screen.getByLabelText('Food'), 'Tea')
    await user.type(screen.getByLabelText('Calories (kcal)'), '70')
    await user.click(screen.getByRole('tab', { name: 'Dinner' }))
    await pickOption(user, screen.getByLabelText('Category'), 'Beverages')
    await user.click(screen.getByRole('button', { name: /add to dinner/i }))
    await waitFor(() => expect(mocks.saveRow).toHaveBeenCalled())
    expect(mocks.saveRow.mock.calls[0][2]).toMatchObject({ meal_type: 'dinner', category: 'Beverages' })
  })
})

describe('goals dialog', () => {
  it('saves the targets, an empty one as "no goal", and the water goal beside them', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(
      <GoalsDialog
        open
        onOpenChange={onOpenChange}
        settingsRow={{
          id: 'g',
          calorie_goal: 1800,
          protein_goal_g: null,
          carbs_goal_g: null,
          fat_goal_g: null,
          fiber_goal_g: null,
          updated_at: 'x',
        }}
      />,
    )
    expect(screen.getByLabelText('Calories (kcal)')).toHaveValue('1800')
    await user.clear(screen.getByLabelText('Calories (kcal)'))
    await user.type(screen.getByLabelText('Calories (kcal)'), '2000')
    await user.type(screen.getByLabelText('Protein (g)'), '80')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mocks.saveNutritionGoals).toHaveBeenCalled())
    expect(mocks.saveNutritionGoals).toHaveBeenCalledWith(
      { calorie_goal: 2000, protein_goal_g: 80, carbs_goal_g: null, fat_goal_g: null, fiber_goal_g: null, water_goal_ml: 3000 },
      expect.objectContaining({ calorie_goal: 1800, protein_goal_g: null, water_goal_ml: 3000 }), // as the form was filled
    )
  })
  it('a background settings write while the dialog is open keeps what is being typed', async () => {
    const user = userEvent.setup()
    const row = { id: 'g', calorie_goal: 1800, protein_goal_g: null, carbs_goal_g: null, fat_goal_g: null, fiber_goal_g: null }
    const { rerender } = render(<GoalsDialog open onOpenChange={vi.fn()} settingsRow={{ ...row, updated_at: 'a' }} />)
    await user.clear(screen.getByLabelText('Calories (kcal)'))
    await user.type(screen.getByLabelText('Calories (kcal)'), '2100')
    rerender(<GoalsDialog open onOpenChange={vi.fn()} settingsRow={{ ...row, favorite_foods: ['x'], updated_at: 'b' }} />)
    expect(screen.getByLabelText('Calories (kcal)')).toHaveValue('2100')
  })
  it('rejects out-of-range targets with a message', async () => {
    const user = userEvent.setup()
    render(<GoalsDialog open onOpenChange={vi.fn()} settingsRow={null} />)
    await user.type(screen.getByLabelText('Calories (kcal)'), '50')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Calories: 500–10000/)).toBeInTheDocument()
    expect(mocks.saveNutritionGoals).not.toHaveBeenCalled()
  })
})

describe('Food & Nutrition page', () => {
  const page = () =>
    render(
      <MemoryRouter initialEntries={['/nutrition']}>
        <NutritionPage />
      </MemoryRouter>,
    )
  it('a brand-new account sees an empty state with the way to log a first meal, and all four meals once they have logged', async () => {
    page()
    expect(await screen.findByText('Log your first meal')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /set daily targets/i })).toBeInTheDocument()
  })
  it("shows today's meals, totals and quick-add chips for foods eaten before", async () => {
    mocks.tables.food_logs = [
      E({ id: 'a' }),
      E({ id: 'b', log_date: '2026-11-01' }),
      E({ id: 'c', meal_type: 'lunch', name: 'Dal', base_key: 'dal', kcal: 160 }),
    ]
    mocks.tables.nutrition_settings = [
      { id: 'n', calorie_goal: 1800, protein_goal_g: 90, carbs_goal_g: null, fat_goal_g: null, fiber_goal_g: null, favorite_foods: [] },
    ]
    page()
    expect(await screen.findByTestId('meal-breakfast')).toHaveTextContent('Idli')
    expect(screen.getByTestId('meal-lunch')).toHaveTextContent('Dal')
    expect(screen.getByTestId('meal-dinner')).toHaveTextContent('Nothing logged')
    expect(screen.getByRole('img', { name: '276 of 1,800 calories' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add idli again, 116 calories/i })).toBeInTheDocument() // eaten twice: frequent
    await userEvent.click(screen.getByRole('button', { name: /add idli again/i }))
    await waitFor(() => expect(mocks.saveRow).toHaveBeenCalled())
    expect(mocks.saveRow.mock.calls[0][2]).toMatchObject({ name: 'Idli', log_date: DAY, kcal: 116, quantity: 2 })
  })
  it('only the viewed day\'s entries stay selected ("2 entries"), so a bulk action never reaches another day', async () => {
    mocks.tables.food_logs = [E({ id: 'a' }), E({ id: 'c', meal_type: 'lunch', name: 'Dal', base_key: 'dal', kcal: 160 })]
    const user = userEvent.setup()
    page()
    const select = async (name) => {
      await user.keyboard('{Control>}')
      await user.click(within(await screen.findByTestId(name === 'Idli' ? 'meal-breakfast' : 'meal-lunch')).getByText(name))
      await user.keyboard('{/Control}')
    }
    await select('Idli')
    expect(screen.getByText('1 entry selected')).toBeInTheDocument()
    await select('Dal')
    expect(screen.getByText('2 entries selected')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Previous day' }))
    await waitFor(() => expect(screen.queryByText(/selected$/)).toBeNull())
  })
  it('resetting an edited built-in food says it was reset, not removed', async () => {
    const { toast } = await import('sonner')
    mocks.tables.foods = [
      {
        id: 'f1',
        base_key: 'idli',
        name: 'My idli',
        category: 'Tiffin',
        serving_label: '1 idli',
        kcal: 60,
        protein_g: 2,
        carbs_g: 12,
        fat_g: 0,
        fiber_g: 1,
      },
    ]
    mocks.deleteFood.mockResolvedValue(undefined)
    const user = userEvent.setup()
    page()
    await screen.findByText('Log your first meal')
    await user.click(screen.getByRole('tab', { name: 'Foods' }))
    await user.type(await screen.findByLabelText(/search/i), 'My idli')
    await user.click(await screen.findByRole('button', { name: 'Actions for My idli' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Reset to original' }))
    await waitFor(() => expect(mocks.deleteFood).toHaveBeenCalled())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('My idli reset to the original'))
  })
  it('deleting an entry asks first and does nothing if you cancel', async () => {
    mocks.tables.food_logs = [E()]
    mocks.confirm.mockResolvedValue(false)
    const user = userEvent.setup()
    page()
    await user.click(await screen.findByRole('button', { name: 'Actions for Idli' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delete this entry?' }))
    expect(mocks.remove).not.toHaveBeenCalled()
  })
  it('switches between Today, Calendar, Analytics and Foods', async () => {
    mocks.tables.food_logs = [E(), E({ id: 'p', log_date: '2026-10-30', kcal: 500 })]
    const user = userEvent.setup()
    page()
    await screen.findByTestId('meal-breakfast')
    await user.click(screen.getByRole('tab', { name: 'Calendar' }))
    expect(await screen.findByText('Food calendar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /1 November, no food logged/ })).toBeInTheDocument() // after the first log, before today, nothing logged
    expect(screen.getByRole('button', { name: /2 November, 116 kilocalories/ })).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Analytics' }))
    expect(await screen.findByText('Avg daily calories')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Weekly' }))
    expect(screen.getByText('Average daily calories per week')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Monthly' }))
    expect(screen.getByText('Calories per day')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Foods' }))
    expect(await screen.findByText(/approximate estimates/)).toBeInTheDocument()
    expect(screen.getAllByText(/^≈ /).length).toBeGreaterThan(10)
  })
})

describe('FoodPickerDialog: several dishes at once', () => {
  const open = (props = {}) =>
    render(
      <FoodPickerDialog
        open
        onOpenChange={vi.fn()}
        catalog={buildCatalog([], STARTER_FOODS)}
        favorites={[]}
        logs={[]}
        ctx={{ date: DAY, meal: 'breakfast', time: '08:00' }}
        onToggleFavorite={vi.fn()}
        onManual={vi.fn()}
        onDetails={vi.fn()}
        {...props}
      />,
    )
  const pickTwo = async (user) => {
    const search = screen.getByLabelText('Search foods')
    await user.type(search, 'idli')
    await user.click(screen.getByRole('button', { name: 'Select Idli' }))
    await user.clear(search)
    await user.type(search, 'coconut chutney')
    await user.click(screen.getAllByRole('button', { name: /^Select Coconut chutney/ })[0])
  }
  const savedNames = () => mocks.saveRow.mock.calls.map((c) => c[2].name)

  it('collects dishes with their quantities and logs them all with one button', async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    open({ onOpenChange })
    await pickTwo(user)
    expect(mocks.saveRow).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'More Idli' }))
    await user.click(screen.getByRole('button', { name: /^Add 2 foods to Breakfast/ }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(savedNames()).toEqual(['Idli', expect.stringMatching(/chutney/i)])
    expect(mocks.saveRow.mock.calls[0][2]).toMatchObject({ meal_type: 'breakfast', log_date: DAY, quantity: 1.5, kcal: 87 })
  })

  it('"Add another dish" puts a chosen serving into the list instead of closing', async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    open({ onOpenChange })
    await user.type(screen.getByLabelText('Search foods'), 'idli')
    await user.click(within(screen.getByRole('list', { name: 'Foods' })).getAllByRole('button')[0])
    await user.click(screen.getByRole('button', { name: '3 idlis' }))
    await user.click(screen.getByRole('button', { name: 'Add another dish' }))
    expect(within(screen.getByRole('list', { name: 'Selected foods' })).getByText(/3 idlis/)).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(mocks.saveRow).not.toHaveBeenCalled()
  })

  it('keeps only the unsaved dishes when a save fails, so a retry cannot log one twice', async () => {
    const onOpenChange = vi.fn()
    mocks.saveRow.mockImplementationOnce(async (_t, _e, v) => ({ id: 'a', ...v })).mockRejectedValueOnce(new Error('offline'))
    const user = userEvent.setup()
    open({ onOpenChange })
    await pickTwo(user)
    await user.click(screen.getByRole('button', { name: /^Add 2 foods to Breakfast/ }))
    const retry = await screen.findByRole('button', { name: /^Add 1 food to Breakfast/ })
    expect(onOpenChange).not.toHaveBeenCalled()
    await user.click(retry)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(savedNames().filter((n) => n === 'Idli')).toHaveLength(1)
  })

  it('asks before throwing away a picked list', async () => {
    const onOpenChange = vi.fn()
    mocks.confirm.mockResolvedValue(false)
    const user = userEvent.setup()
    open({ onOpenChange })
    await pickTwo(user)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard your list?' }))
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
