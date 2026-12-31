import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { ESTIMATE_BASIS, FOOD_CATEGORIES } from '@lifetrack/constants/foods'
import { MEALS, MEAL_LABEL, categoriesInUse, customServing, entryDraftFromFood, entryRow, foodNutrition, recentFoods, scaleNutrition, searchFoods, servingOptions, servingUnit, supportsCustomWeight } from '@lifetrack/core/nutrition'
import { formatNumber } from '@lifetrack/utils'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { Badge, Chip, ChipGroup, EmptyState, Segmented } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'
import type { CatalogFood, FoodDraft } from '../../lib/coreTypes'
import { estimateOf } from './estimate'
import { useLogFood } from './useLogFood'

type Scope = 'all' | 'recent' | 'favorites'
const CUSTOM_WEIGHT = '__custom_weight__'
const PAGE = 40

export function Star({ on, onPress, name }: { on: boolean; onPress: () => void; name: string }) {
  const { colors } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={on ? `Remove ${name} from favourites` : `Add ${name} to favourites`} accessibilityState={{ selected: on }} onPress={onPress} hitSlop={8} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={on ? 'star' : 'star-outline'} size={20} color={on ? colors.warning : colors.mutedForeground} />
    </Pressable>
  )
}

/** One line, and out of the way while searching: six rows of these kept the matches behind the keyboard, so typing seemed to do nothing. */
export function CategoryRow({ query, value, categories, onChange }: { query: string; value: string; categories: string[]; onChange: (category: string) => void }) {
  if (query.trim() && value === 'all') return null
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} accessibilityLabel="Food categories">
      <Chip label="All" selected={value === 'all'} onPress={() => onChange('all')} />
      {categories.map((c) => <Chip key={c} label={c} selected={value === c} onPress={() => onChange(c)} />)}
    </ScrollView>
  )
}

/** How much of the food that was picked, as it is entered so far. */
interface Choice { variant: string; serving: string; grams: string; qty: string; meal: string }
const firstChoice = (food: CatalogFood, meal: string): Choice => ({ variant: '', serving: servingOptions(food)[0].label, grams: '', qty: '1', meal })
function portionOf(food: CatalogFood, c: Choice) {
  const options = servingOptions(food)
  const byWeight = c.serving === CUSTOM_WEIGHT
  const weighed = byWeight ? customServing(food, c.grams) : null
  const serving = byWeight ? weighed ?? options[0] : options.find((o) => o.label === c.serving) ?? options[0]
  const q = Number(c.qty)
  const valid = q > 0 && q <= 100 && (!byWeight || !!weighed)
  const total = scaleNutrition(scaleNutrition(foodNutrition(food, c.variant), 1, serving.factor), valid ? q : 0)
  return { options, byWeight, weighed, serving, valid, quantity: valid ? Math.round(q * 100) / 100 : 1, total }
}

function Detail({ food, choice: c, portion, set, favorite, onToggleFavorite, onBack, onDetails }: { food: CatalogFood; choice: Choice; portion: ReturnType<typeof portionOf>; set: (patch: Partial<Choice>) => void; favorite: boolean; onToggleFavorite: () => void; onBack: () => void; onDetails: () => void }) {
  const { colors } = useTheme()
  const { options, byWeight, weighed, valid, total } = portion
  const step = (d: number) => set({ qty: String(Math.max(0.5, Math.round(((valid ? Number(c.qty) : 1) + d) * 100) / 100)) })
  return (<>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to results" onPress={onBack} hitSlop={8} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="arrow-back" size={22} color={colors.foreground} /></Pressable>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.foreground, fontSize: 18, fontWeight: '600' }}>{food.name}</Text>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><Txt variant="small" muted>{food.category}</Txt>{food.approximate ? <Badge tone="warning">{estimateOf(food)?.label ?? 'Approximate'}</Badge> : null}</View>
        {food.approximate ? <Txt variant="small" muted>{estimateOf(food)?.hint ?? ESTIMATE_BASIS.recipe.hint} You can change the numbers when you add it.</Txt> : null}
      </View>
      <Star on={favorite} onPress={onToggleFavorite} name={food.name} />
    </View>
    {food.variants.length > 0 ? <ChipGroup label="Preparation" value={c.variant} options={[{ value: '', label: 'Standard' }, ...food.variants.map((v) => ({ value: v.label, label: v.label }))]} onChange={(variant) => set({ variant })} /> : null}
    <ChipGroup label="Serving size" value={c.serving} options={[...options.map((o) => ({ value: o.label, label: o.label })), ...(supportsCustomWeight(food) ? [{ value: CUSTOM_WEIGHT, label: 'Custom weight' }] : [])]} onChange={(serving) => set({ serving })} />
    {byWeight ? <Field label={`Amount in ${servingUnit(food) === 'ml' ? 'millilitres' : 'grams'}`} value={c.grams} onChangeText={(grams) => set({ grams })} keyboardType="decimal-pad" placeholder="e.g. 175" error={c.grams !== '' && !weighed ? 'Enter an amount above 0' : undefined} /> : null}
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}><Txt>How many?</Txt></View>
      <Button title="−" variant="ghost" onPress={() => step(-0.5)} />
      <View style={{ width: 84 }}><Field label="Quantity" value={c.qty} onChangeText={(qty) => set({ qty })} keyboardType="decimal-pad" error={valid ? undefined : 'Enter 0.01–100'} /></View>
      <Button title="+" variant="ghost" onPress={() => step(0.5)} />
    </View>
    <View accessibilityLiveRegion="polite" style={{ padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.muted }}>
      <Text style={{ color: colors.foreground, fontSize: 24, fontWeight: '700' }}>{formatNumber(Math.round(total.kcal))} <Text style={{ fontSize: 14, fontWeight: '400', color: colors.mutedForeground }}>kcal</Text></Text>
      <Txt variant="small" muted>Protein {total.protein_g} g · Carbs {total.carbs_g} g · Fat {total.fat_g} g · Fibre {total.fiber_g} g</Txt>
    </View>
    <ChipGroup label="Meal" value={c.meal} options={MEALS.map((m) => ({ value: m.id, label: m.label }))} onChange={(meal) => set({ meal })} />
    <Button title="Add notes, date or time" variant="ghost" onPress={onDetails} />
  </>)
}

/** Search foods, then pick preparation, serving and quantity with live nutrition. */
export function FoodPicker({ visible, onClose, catalog, favorites, logs, ctx, onToggleFavorite, onManual, onDetails }: { visible: boolean; onClose: () => void; catalog: CatalogFood[]; favorites: string[]; logs: RowOf<'food_logs'>[]; ctx: { date: string; meal: string; time: string }; onToggleFavorite: (ref: string) => void; onManual: (name: string) => void; onDetails: (draft: FoodDraft) => void }) {
  const { colors } = useTheme()
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [category, setCategory] = useState('all')
  const [picked, setPicked] = useState<string | null>(null)
  const [choice, setChoice] = useState<Choice | null>(null)
  useEffect(() => { if (visible) { setQuery(''); setScope('all'); setCategory('all'); setPicked(null); setShown(PAGE) } }, [visible])
  const recentRefs = useMemo(() => recentFoods(logs, 40).map((r) => r.ref).filter(Boolean) as string[], [logs])
  const categories = useMemo(() => categoriesInUse(catalog, FOOD_CATEGORIES), [catalog])
  const [shown, setShown] = useState(PAGE)
  useEffect(() => setShown(PAGE), [query, scope, category])
  const results = useMemo(() => {
    const found = searchFoods(catalog, { query, category, scope, favorites, recentRefs })
    if (query.trim() || scope !== 'all') return found
    return [...found.filter((f) => f.meals.includes(ctx.meal)), ...found.filter((f) => !f.meals.includes(ctx.meal))]
  }, [catalog, query, category, scope, favorites, recentRefs, ctx.meal])
  const current = picked && choice ? catalog.find((f) => f.ref === picked) : null
  const portion = current && choice ? portionOf(current, choice) : null
  const draft = () => entryDraftFromFood(current, { variant: choice!.variant, serving: portion!.serving, quantity: portion!.quantity, meal: choice!.meal, date: ctx.date, time: ctx.time }) as FoodDraft
  const pick = (f: CatalogFood) => { setChoice(firstChoice(f, ctx.meal)); setPicked(f.ref) }
  const log = useLogFood()
  // Gone back to the foods meanwhile, or closed: what is open by then stays.
  const [add, pending] = useSheetSave(visible && picked, onClose, async (newId) => { await log(newId, entryRow(draft())); return true })
  return (
    // The button that adds is always in reach, also with the keyboard open; Back returns to the foods that were found.
    <Sheet visible={visible} title={current ? 'Add food' : `Add to ${MEAL_LABEL[ctx.meal]}`} onClose={onClose} onBack={current ? () => setPicked(null) : undefined} saving={pending}
      footer={current && choice && portion ? <Button title={`Add to ${MEAL_LABEL[choice.meal]}`} onPress={add} loading={pending} disabled={!portion.valid} /> : undefined}>
      {current && choice && portion ? (
        <Detail food={current} choice={choice} portion={portion} set={(patch) => setChoice((c) => c && { ...c, ...patch })} favorite={favorites.includes(current.ref)} onToggleFavorite={() => onToggleFavorite(current.ref)} onBack={() => setPicked(null)} onDetails={() => onDetails(draft())} />
      ) : (<>
        <Field label="Search foods" value={query} onChangeText={setQuery} placeholder="Idli, biryani, இட்லி…" autoFocus returnKeyType="search" />
        <Segmented value={scope} onChange={setScope} options={[{ value: 'all', label: 'All' }, { value: 'recent', label: 'Recent' }, { value: 'favorites', label: 'Favourites' }]} />
        <CategoryRow query={query} value={category} categories={categories} onChange={setCategory} />
        {results.length === 0 ? <EmptyState title={scope === 'favorites' ? 'No favourites yet' : scope === 'recent' ? 'Nothing eaten recently' : 'No match'} description={scope === 'favorites' ? 'Tap the star on a food to keep it here.' : 'Try another spelling, or enter it yourself.'} /> : results.slice(0, shown).map((f) => (
          <View key={f.ref} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${f.name}, ${Math.round(f.kcal)} calories`} onPress={() => pick(f)} style={{ flex: 1, minHeight: 56, paddingVertical: 6, justifyContent: 'center' }}>
              <Text style={{ color: colors.foreground, fontWeight: '500', fontSize: 16 }}>{f.name}{f.source !== 'starter' ? <Text style={{ color: colors.primary, fontSize: 12 }}>{f.source === 'custom' ? '  yours' : '  edited'}</Text> : null}</Text>
              <Txt variant="small" muted>{f.serving_label} · P {f.protein_g} · C {f.carbs_g} · F {f.fat_g}</Txt>
            </Pressable>
            <Text style={{ color: colors.foreground, fontWeight: '700' }}>{formatNumber(Math.round(f.kcal))}<Text style={{ color: colors.mutedForeground, fontWeight: '400', fontSize: 12 }}> kcal</Text></Text>
            <Star on={favorites.includes(f.ref)} onPress={() => onToggleFavorite(f.ref)} name={f.name} />
          </View>
        ))}
        {results.length > shown ? <Button title={`Show more (${results.length - shown} more)`} variant="ghost" onPress={() => setShown((c: number) => c + PAGE)} /> : null}
        <Txt variant="small" muted>{results.length} food{results.length === 1 ? '' : 's'} · Built-in values are approximate. Edit any food in the Foods tab.</Txt>
        <Button title="Enter manually" variant="ghost" onPress={() => onManual(query.trim())} />
      </>)}
    </Sheet>
  )
}
