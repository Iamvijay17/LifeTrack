import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Target } from 'lucide-react'
import { FOOD_CATEGORIES } from '@lifetrack/constants/foods'
import { SelectionBar, useContextMenu, usePageContextMenu, useSelection } from '@/components/context-menu'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, PageSkeleton } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/misc'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { saveOnNewest } from '@/hooks/saveOnNewest'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { duplicateDraft, entriesOn, entryRow, foodKeyOf, guessMeal, perServing, withFavorite } from '@/domain/nutrition'
import { formatNumber, timeStrInTz } from '@/lib/dates'
import { lazyFile } from '@/lib/lazyFile'
import { entryBulkItems, entryItems, mealSectionItems, nutritionPageItems } from './contextMenu'
import { CalendarTab } from './CalendarTab'
import { TodayTab } from './TodayTab'
import { logEntry } from './logEntry'
import { useNutrition } from './useNutrition'

// The forms bring the validation library and the analytics the chart library: the day's food waits for neither.
const FoodEntryFlow = lazyFile(() => import('./FoodEntryFlow')).dialog('FoodEntryFlow')
const GoalsDialog = lazyFile(() => import('./GoalsDialog')).dialog('GoalsDialog')
const CustomFoodDialog = lazyFile(() => import('./CustomFoodDialog')).dialog('CustomFoodDialog')
const FoodsTab = lazyFile(() => import('./FoodsTab')).part('FoodsTab', <PageSkeleton variant="list" />)
const AnalyticsTab = lazyFile(() => import('./AnalyticsTab')).part('AnalyticsTab', <PageSkeleton variant="chart" />)

const TABS = [
  { value: 'today', label: 'Today' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'analytics', label: 'Analytics' },
  { value: 'foods', label: 'Foods' },
]

const star = (food, on) =>
  saveOnNewest(
    'nutrition_settings',
    (row) => ({ favorite_foods: withFavorite(row?.favorite_foods ?? [], food, on) }),
    'Your favourites have not loaded yet.',
  )

export default function NutritionPage() {
  const today = useToday()
  const { settings } = useSettings()
  const tz = settings.timezone
  const nowTime = () => timeStrInTz(new Date(), tz)
  const nutrition = useNutrition()
  const n = { ...nutrition, waterGoal: settings.water_goal_ml }
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'today'
  const setTab = (value) => setParams(value === 'today' ? {} : { tab: value }, { replace: true })
  const [chosen, setChosen] = useState(null)
  const day = chosen ?? today
  const [flow, setFlow] = useState(null)
  const [goalsOpen, setGoalsOpen] = useState(false)
  const [foodDialog, setFoodDialog] = useState({ open: false, food: null })

  const [setStar] = useAction(star, { per: (food, on) => `${food.ref} ${on}` })
  const toggleFavorite = (ref) =>
    setStar(
      n.catalog.find((f) => f.ref === ref),
      !n.favorites.includes(ref),
    )
  const [quickAdd] = useAction(
    (entry, date) => {
      const meal = date === today ? guessMeal(Number(nowTime().slice(0, 2))) : entry.meal_type
      return logEntry(entryRow(duplicateDraft(entry, { date, meal, time: date === today ? nowTime() : '' })))
    },
    { per: foodKeyOf },
  )
  const removeEntry = useConfirmedDelete('food_logs', 'Entry deleted')

  const actions = useMemo(
    () => ({
      quickAdd,
      openAdd: ({ date = day, meal } = {}) => setFlow({ mode: 'pick', date, meal: meal ?? guessMeal(Number(nowTime().slice(0, 2))) }),
      openEdit: (entry) =>
        setFlow({
          mode: 'form',
          entry,
          title: 'Edit food entry',
          draft: { ...entry, quantity: Number(entry.quantity), log_time: entry.log_time?.slice(0, 5) ?? '', per: perServing(entry) },
        }),
      openDuplicate: (entry, date) =>
        setFlow({
          mode: 'form',
          entry: null,
          title: 'Duplicate entry',
          draft: duplicateDraft(entry, { date, time: '' }),
        }),
      deleteEntry: (entry) =>
        removeEntry(entry.id, { title: 'Delete this entry?', description: `${entry.name} · ${formatNumber(Math.round(entry.kcal))} kcal` }),
    }),
    // nowTime closes over the timezone only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [day, quickAdd, removeEntry, tz],
  )
  // The Command Center's "Log food" arrives as ?add=1 and opens the picker, once.
  useEffect(() => {
    if (params.get('add') !== '1') return
    actions.openAdd({ date: day })
    setParams(
      (p) => {
        const q = new URLSearchParams(p)
        q.delete('add')
        return q
      },
      { replace: true },
    )
  }, [params, setParams, actions, day])
  const menu = useContextMenu()
  // Only the viewed day's entries are on screen, so only they can be selected ("select all" must not reach other days).
  const sel = useSelection(useMemo(() => entriesOn(n.logs, day).map((l) => l.id), [n.logs, day]))
  const bulk = (ids) => entryBulkItems(ids.map((id) => n.logs.find((l) => l.id === id)).filter(Boolean))
  usePageContextMenu(() =>
    nutritionPageItems({
      day,
      today,
      openAdd: actions.openAdd,
      openGoals: () => setGoalsOpen(true),
      goToday: () => setChosen(null),
    }),
  )
  const entryProps = (entry) => ({
    ...sel.itemProps(entry.id),
    ...menu.bind(
      () => {
        const ids = sel.targets(entry.id)
        return ids.length > 1 ? bulk(ids) : entryItems(entry, { day, actions, select: sel.add })
      },
      { label: `Actions for ${entry.name}` },
    ),
  })
  const mealProps = (meal) => menu.bind(() => mealSectionItems(meal, { day, openAdd: actions.openAdd }), { label: `${meal.label} actions` })
  const categories = useMemo(() => [...new Set([...FOOD_CATEGORIES, ...n.catalog.map((f) => f.category)])], [n.catalog])
  const openDay = (d) => {
    setChosen(d)
    setTab('today')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <>
      <PageHeader
        inline
        title="Food & Nutrition"
        description="Calories, macros and water, with Indian starter foods you can edit."
        actions={
          <>
            <Button variant="outline" onClick={() => setGoalsOpen(true)}>
              <Target className="h-4 w-4" aria-hidden />
              <span className="max-sm:sr-only">Targets</span>
            </Button>
            <Button onClick={() => actions.openAdd({ date: day })}>
              <Plus className="h-4 w-4" aria-hidden />
              Log food
            </Button>
          </>
        }
      />
      <DataGate loading={n.loading} error={n.error} onRetry={n.refetch} cards={4}>
        <div className="space-y-5">
          <Segmented value={tab} onChange={setTab} options={TABS} className="w-full sm:w-auto [&>button]:flex-1 sm:[&>button]:flex-none" />
          {tab === 'today' && (
            <TodayTab
              n={n}
              day={day}
              today={today}
              nowTime={nowTime}
              setDay={setChosen}
              actions={{ ...actions, entryProps, mealProps }}
              goalsDialog={() => setGoalsOpen(true)}
            />
          )}
          {tab === 'calendar' && (
            <CalendarTab n={n} today={today} weekStartsOn={settings.week_starts_on} selected={day} onSelect={setChosen} actions={actions} />
          )}
          {tab === 'analytics' && (
            <AnalyticsTab
              n={n}
              today={today}
              weekStartsOn={settings.week_starts_on}
              onOpenDay={openDay}
              waterGoal={settings.water_goal_ml}
            />
          )}
          {tab === 'foods' && (
            <FoodsTab
              n={n}
              toggleFavorite={toggleFavorite}
              onCreate={() => setFoodDialog({ open: true, food: null })}
              onEdit={(food) => setFoodDialog({ open: true, food })}
            />
          )}
        </div>
      </DataGate>
      <SelectionBar selection={sel} noun="entry" build={() => bulk([...sel.selected])} />
      <FoodEntryFlow
        open={!!flow}
        flow={flow}
        setFlow={setFlow}
        n={n}
        today={today}
        nowTime={nowTime}
        toggleFavorite={toggleFavorite}
        categories={categories}
      />
      <GoalsDialog open={goalsOpen && !n.loading} onOpenChange={setGoalsOpen} settingsRow={n.settingsRow} />
      <CustomFoodDialog
        open={foodDialog.open}
        onOpenChange={(o) => setFoodDialog((d) => ({ ...d, open: o }))}
        food={foodDialog.food}
        catalog={n.catalog}
        categories={categories}
      />
    </>
  )
}
