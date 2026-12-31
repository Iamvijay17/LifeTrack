import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { FOOD_CATEGORIES } from '@lifetrack/constants/foods'
import { findDuplicateFood } from '@lifetrack/core/nutrition'
import { blankCustomFood, customFoodFormSchema, customFoodToForm, customFoodToPayload } from '@lifetrack/schemas'
import { api } from '../../data/client'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { SelectField } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import type { CatalogFood } from '../../lib/coreTypes'

/** Create your own food or edit one. Editing a built-in starter food saves YOUR copy (the starter list never changes). */
export function FoodForm({ visible, food, catalog, categories, onClose }: { visible: boolean; food: CatalogFood | null; catalog: CatalogFood[]; categories: string[]; onClose: () => void }) {
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(customFoodFormSchema, blankCustomFood())
  useEffect(() => { if (visible) setDuplicate(undefined)
    if (visible) reset(food ? customFoodToForm({ ...food, aliases: food.own_aliases, source: food.numbers_from }) : blankCustomFood(), food?.id ? { id: food.id } : null) }, [visible, food?.ref]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [duplicate, setDuplicate] = useState<string | undefined>()
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    setDuplicate(undefined)
    const v = validate()
    if (!v) return
    const row = customFoodToPayload(v)
    // One dish, one entry: a name (or other name) a food in the list already has is refused, with a pointer to it.
    const same = findDuplicateFood(catalog, row.name, { exceptRef: food?.ref, aliases: row.aliases })
    if (same) { setDuplicate(`"${same.name}" is already in your food list. Search for it, or edit it to change its numbers.`); return }
    if (!food) await api.addRow('foods', newId, row)
    else if (food.source === 'starter') await api.saveFoodCopy(food.base_key!, { ...row, variants: food.variants }, { ...edit(customFoodToPayload).before, variants: food.variants })
    else await api.saveEdit('foods', edit(customFoodToPayload), row)
    return true
  })
  const cats = [...new Set([...(categories.length ? categories : FOOD_CATEGORIES), values.category].filter(Boolean))]
  const chain = useFieldChain(['serving_label', 'serving_g', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'servings'], ['aliases', 'source', 'notes'])
  const num = (key: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g' | 'fiber_g', label: string) => <View style={{ flexBasis: '30%', flexGrow: 1 }}><Field label={label} {...chain(key)} value={values[key]} onChangeText={(t) => set(key, t)} error={errors[key]} keyboardType="decimal-pad" /></View>
  return (
    <Sheet visible={visible} title={!food ? 'Create a food' : food.source === 'starter' ? `Edit ${food.name}` : 'Edit food'} onClose={onClose} {...guard} saving={pending} footer={<Button title="Save food" onPress={save} loading={pending} />}>
      {food?.source === 'starter' ? <Txt variant="small" muted>This saves your own copy; the original estimate stays available to reset to.</Txt> : null}
      <Field label="Name" value={values.name} onChangeText={(t) => set('name', t)} error={duplicate ?? errors.name} maxLength={80} autoFocus={!food} />
      <SelectField label="Category" value={values.category} options={cats.map((c) => ({ value: c, label: c }))} onChange={(v) => set('category', v)} error={errors.category} />
      <Field label="One serving is" {...chain('serving_label')} value={values.serving_label} onChangeText={(t) => set('serving_label', t)} error={errors.serving_label} maxLength={60} placeholder="1 katori (150 g)" />
      <Field label="Weight of one serving (g, optional)" {...chain('serving_g')} value={values.serving_g} onChangeText={(t) => set('serving_g', t)} error={errors.serving_g} keyboardType="decimal-pad" />
      <Txt variant="small" muted>Nutrition in ONE serving</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{num('kcal', 'Calories')}{num('protein_g', 'Protein g')}{num('carbs_g', 'Carbs g')}{num('fat_g', 'Fat g')}{num('fiber_g', 'Fibre g')}</View>
      <Field label="Other serving sizes (optional)" {...chain('servings')} value={values.servings} onChangeText={(t) => set('servings', t)} error={errors.servings} multiline numberOfLines={3} placeholder={'2 idlis = 2\n1 plate = 3'} style={{ minHeight: 76, textAlignVertical: 'top', paddingTop: 12 }} />
      <Txt variant="small" muted>One per line, as name = how many servings.</Txt>
      <Field label="Other names (optional)" {...chain('aliases')} value={values.aliases} onChangeText={(t) => set('aliases', t)} error={errors.aliases} maxLength={800} placeholder="e.g. பொங்கல், khara pongal" />
      <Txt variant="small" muted>Separate with commas. A Tamil name or another spelling helps search find it.</Txt>
      <Field label="Where are these numbers from? (optional)" {...chain('source')} value={values.source} onChangeText={(t) => set('source', t)} error={errors.source} maxLength={80} placeholder="e.g. packet label, my recipe" />
      <Field label="Notes (optional)" {...chain('notes')} value={values.notes} onChangeText={(t) => set('notes', t)} error={errors.notes} maxLength={300} />
    </Sheet>
  )
}
