import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { CATEGORIES_BY_TYPE, PAYMENT_METHODS, TX_TYPES } from '@lifetrack/core/finance'
import { FREQUENCIES } from '@lifetrack/core/recurring'
import { CURRENCIES, parseMoney } from '@lifetrack/utils'
import { blankRecurringRule, blankSavingsGoal, blankTransaction, parseAmountOrThrow, recurringRuleFormSchema, recurringRuleToForm, recurringRuleToPayload, savingsGoalFormSchema, savingsGoalToForm, savingsGoalToPayload, transactionFormSchema, transactionToForm, transactionToPayload } from '@lifetrack/schemas'
import { api } from '../../data/client'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useSettings } from '../../hooks/useSettings'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { Chip, ChipGroup, DateField, Segmented } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import type { RowOf } from '../../data/rows'

type TxType = 'expense' | 'income' | 'savings'

// Categories typed in during this app session, per transaction type (saved rows keep their own category anyway).
const customCats: Record<TxType, string[]> = { expense: [], income: [], savings: [] }

function CategoryPicker({ type, value, onChange }: { type: TxType; value: string; onChange: (category: string) => void }) {
  const [last, setLast] = useState<string | null>(null) // the one chosen before; while it is set, a new one is being typed
  const [custom, setCustom] = useState('')
  const cats = [...new Set([...(CATEGORIES_BY_TYPE as Record<TxType, string[]>)[type], ...customCats[type], last ?? value])].filter(Boolean)
  const close = () => { setLast(null); setCustom('') }
  // The form follows what is typed, so saving without the Add button keeps the new category too. An emptied field gives the last one back.
  const typeCustom = (text: string) => { setCustom(text); onChange(text.trim().slice(0, 40) || last!) }
  const commitCustom = () => { if (!cats.includes(value)) customCats[type].push(value); close() }
  return (<>
    <ChipGroup label="Category" value={value} options={cats.map((c) => ({ value: c, label: c }))} onChange={(c) => { close(); onChange(c) }} />
    {last !== null ? (
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Field label="New category" value={custom} onChangeText={typeCustom} placeholder="e.g. Rent" maxLength={40} autoFocus onSubmitEditing={commitCustom} /></View>
        <Button title="Add" onPress={commitCustom} />
      </View>
    ) : <View style={{ flexDirection: 'row' }}><Chip label="+ Add new category" onPress={() => setLast(value)} /></View>}
  </>)
}

export function TransactionForm({ visible, txn, defaultType, today, onClose }: { visible: boolean; txn: RowOf<'transactions'> | null; defaultType: TxType; today: string; onClose: () => void }) {
  const { settings } = useSettings()
  const first = (t: TxType) => (CATEGORIES_BY_TYPE as Record<TxType, string[]>)[t][0]
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(transactionFormSchema, blankTransaction(defaultType, first(defaultType), today))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(txn ? transactionToForm(txn) : blankTransaction(defaultType, first(defaultType), today), txn) }, [visible, txn?.id, defaultType]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = transactionToPayload(v)
    if (txn) await api.saveEdit('transactions', edit(transactionToPayload), row); else await api.addRow('transactions', newId, row)
    return true
  })
  const type = values.type as TxType
  return (
    <Sheet visible={visible} title={txn ? 'Edit transaction' : 'Add transaction'} onClose={onClose} {...guard} saving={pending} footer={<Button title={txn ? 'Save changes' : 'Add'} onPress={save} loading={pending} />}>
      <Segmented value={type} options={TX_TYPES as { value: TxType; label: string }[]} onChange={(v) => { set('type', v); if (!(CATEGORIES_BY_TYPE as Record<TxType, string[]>)[v].includes(values.category)) set('category', first(v)) }} />
      <Field label={`Amount (${CURRENCIES[settings.currency]?.symbol ?? '₹'})`} value={values.amount} onChangeText={(t) => set('amount', t)} error={errors.amount} keyboardType="decimal-pad" placeholder="0.00" autoFocus={!txn} />
      <DateField label="Date" value={values.txn_date} onChange={(v) => set('txn_date', v)} error={errors.txn_date} />
      <CategoryPicker key={type} type={type} value={values.category} onChange={(v) => set('category', v)} />
      <ChipGroup label="Payment method" value={values.payment_method} options={(PAYMENT_METHODS as string[]).map((m) => ({ value: m as typeof values.payment_method, label: m }))} onChange={(v) => set('payment_method', v)} />
      <Field label="Note" value={values.note} onChangeText={(t) => set('note', t)} placeholder="Optional" maxLength={300} />
    </Sheet>
  )
}

/** `bill` is the Bills view's wording of the same form: always an expense, starting in `category`. */
export function RecurringRuleForm({ visible, rule, today, onClose, bill = false, category }: { visible: boolean; rule: RowOf<'recurring_rules'> | null; today: string; onClose: () => void; bill?: boolean; category?: string }) {
  const { settings } = useSettings()
  const first = (t: TxType) => (CATEGORIES_BY_TYPE as Record<TxType, string[]>)[t][0]
  const blank = () => blankRecurringRule(category ?? first('expense'), today)
  const { values, errors, set, reset, validate, edit, guard } = useZodForm<typeof recurringRuleFormSchema, RowOf<'recurring_rules'>>(recurringRuleFormSchema, blank())
  useEffect(() => { if (visible) reset(rule ? recurringRuleToForm(rule) : blank(), rule) }, [visible, rule?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const from = rule ? edit(recurringRuleToPayload) : null
    const row = recurringRuleToPayload(v, from?.row)
    if (from) await api.saveEdit('recurring_rules', from, row); else await api.addRow('recurring_rules', newId, row)
    return true
  })
  const type = values.type as TxType
  return (
    <Sheet visible={visible} title={`${rule ? 'Edit' : 'New'} ${bill ? 'bill' : 'recurring rule'}`} onClose={onClose} {...guard} saving={pending} footer={<Button title={rule ? 'Save changes' : bill ? 'Add bill' : 'Create rule'} onPress={save} loading={pending} />}>
      {bill ? null : <Segmented value={type} options={TX_TYPES as { value: TxType; label: string }[]} onChange={(v) => { set('type', v); if (!(CATEGORIES_BY_TYPE as Record<TxType, string[]>)[v].includes(values.category)) set('category', first(v)) }} />}
      <Field label={`Amount (${CURRENCIES[settings.currency]?.symbol ?? '₹'})`} value={values.amount} onChangeText={(t) => set('amount', t)} error={errors.amount} keyboardType="decimal-pad" placeholder="0.00" autoFocus={!rule} />
      <ChipGroup label="Repeats" value={values.frequency} options={FREQUENCIES as { value: typeof values.frequency; label: string }[]} onChange={(v) => set('frequency', v)} />
      <DateField label={bill ? 'Due date' : rule ? 'Next date' : 'First date'} value={values.next_date} onChange={(v) => set('next_date', v)} error={errors.next_date} />
      {!rule && values.next_date < today ? <Txt variant="small" muted>Every charge from this date up to today is added when you save.</Txt> : null}
      <DateField label="End date (optional)" value={values.end_date} onChange={(v) => set('end_date', v)} error={errors.end_date} clearable />
      <CategoryPicker key={type} type={type} value={values.category} onChange={(v) => set('category', v)} />
      <ChipGroup label="Payment method" value={values.payment_method} options={(PAYMENT_METHODS as string[]).map((m) => ({ value: m as typeof values.payment_method, label: m }))} onChange={(v) => set('payment_method', v)} />
      <Field label={bill ? 'Name' : 'Note'} value={values.note} onChangeText={(t) => set('note', t)} error={errors.note} placeholder="e.g. Rent" maxLength={300} />
    </Sheet>
  )
}

export function SavingsGoalForm({ visible, goal, onClose }: { visible: boolean; goal: RowOf<'savings_goals'> | null; onClose: () => void }) {
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(savingsGoalFormSchema, blankSavingsGoal())
  // The values the sheet opened with: an unchanged "saved so far" is left out of the update, so money another device added meanwhile stays.
  const opened = useRef<ReturnType<typeof savingsGoalToForm> | null>(null)
  useEffect(() => {
    if (!visible) return
    opened.current = goal ? savingsGoalToForm(goal) : null
    reset(opened.current ?? blankSavingsGoal(), goal)
  }, [visible, goal?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = savingsGoalToPayload(v, opened.current)
    if (goal) await api.saveEdit('savings_goals', edit((x) => savingsGoalToPayload(x)), row); else await api.addRow('savings_goals', newId, row)
    return true
  })
  const chain = useFieldChain(['name', 'target', 'saved'])
  return (
    <Sheet visible={visible} title={goal ? 'Edit savings goal' : 'New savings goal'} onClose={onClose} {...guard} saving={pending} footer={<Button title={goal ? 'Save changes' : 'Create goal'} onPress={save} loading={pending} />}>
      <Field label="What are you saving for?" {...chain('name')} value={values.name} onChangeText={(t) => set('name', t)} error={errors.name} placeholder="e.g. Emergency fund" autoFocus={!goal} maxLength={80} />
      <Field label="Target amount" {...chain('target')} value={values.target} onChangeText={(t) => set('target', t)} error={errors.target} keyboardType="decimal-pad" />
      <Field label="Saved so far" {...chain('saved')} value={values.saved} onChangeText={(t) => set('saved', t)} error={errors.saved} keyboardType="decimal-pad" placeholder="0" />
      <DateField label="Target date (optional)" value={values.target_date} onChange={(v) => set('target_date', v)} error={errors.target_date} clearable />
    </Sheet>
  )
}

/** One amount input in a sheet (used for "add funds" and the budgets). `onSubmit` is also told whether the amount is still the one the sheet opened with. */
export function AmountSheet({ visible, title, description, label, initial = '', submitLabel, allowZero, errorText, onSubmit, onClose }: { visible: boolean; title: string; description?: string; label: string; initial?: string; submitLabel: string; allowZero?: boolean; errorText: string; onSubmit: (paise: number, unchanged: boolean) => Promise<unknown> | null; onClose: () => void }) {
  const [v, setV] = useState(initial)
  const [opened, setOpened] = useState(initial)
  const [error, setError] = useState('')
  // Filled when it opens. `initial` may change while it is open (a budget set on another device): what is being typed stays.
  useEffect(() => { if (visible) { setV(initial); setOpened(initial); setError('') } }, [visible]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [submit, pending] = useSheetSave(visible, onClose, async () => {
    let paise: number
    try { paise = parseAmountOrThrow(v, errorText, { allowZero }) } catch (e) { setError((e as Error).message); return }
    await onSubmit(paise, paise === parseMoney(opened))
    return true
  })
  return (
    <Sheet visible={visible} title={title} onClose={onClose} unsaved={v !== opened} saving={pending} footer={<Button title={submitLabel} onPress={submit} loading={pending} />}>
      {description ? <Txt muted>{description}</Txt> : null}
      <Field label={label} value={v} onChangeText={(t) => { setV(t); setError('') }} error={error} keyboardType="decimal-pad" placeholder="0.00" autoFocus />
    </Sheet>
  )
}
