import { useState } from 'react'
import { Pressable, Text } from 'react-native'
import { CATEGORIES_BY_TYPE, budgetsToCopy, categoryBudgets } from '@lifetrack/core/finance'
import { fmtDay, paiseToInput, plural } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useAction } from '../../hooks/useAction'
import { useRemove } from '../../hooks/useRemove'
import { useTheme } from '../../providers/ThemeProvider'
import { ActionSheet, Sheet, afterSheetClose } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { ChipGroup, EmptyState, ProgressBar } from '../../ui/controls'
import { details } from '../../ui/details'
import { Button, Card, Txt } from '../../ui'
import { AmountSheet } from './forms'
import type { RowOf } from '../../data/rows'

/** The month's budget per category: every expense of the month counts, whatever the screen is filtered to. */
export function CategoryBudgets({ budgets, transactions, month, money }: { budgets: RowOf<'budgets'>[]; transactions: RowOf<'transactions'>[]; month: string | null; money: (p: number) => string }) {
  const { colors } = useTheme()
  const [picking, setPicking] = useState(false)
  const [editing, setEditing] = useState<{ category: string; month: string; allocated?: number } | null>(null)
  const [menu, setMenu] = useState<(typeof rows)[number] | null>(null)
  const [remove] = useRemove('budgets')
  const [copy, copying] = useAction(api.copyBudgets)
  const rows = month ? categoryBudgets(budgets, transactions, month) : []
  const missing = month ? budgetsToCopy(budgets, month) : []
  // Built-in categories plus any already used for an expense, minus those that have a budget.
  const free = [...new Set<string>([...(CATEGORIES_BY_TYPE.expense as string[]), ...transactions.filter((t) => t.type === 'expense').map((t) => t.category)])]
    .filter((c) => !rows.some((r) => r.category === c))
  const tone = (level: string) => (level === 'danger' ? colors.danger : level === 'warning' ? colors.warning : colors.success)
  return (
    <Card>
      <Txt variant="heading">Category budgets{month ? ` · ${fmtDay(month, 'MMM yyyy')}` : ''}</Txt>
      {!month ? <Txt muted>Budgets are monthly. Choose a single month to see them.</Txt> : (<>
        {rows.length === 0 ? <EmptyState title="No category budgets" description="Give Food, Travel or any other category its own limit for this month." />
          : rows.map((b) => {
            const state = [`${money(b.spent)} of ${money(b.allocated)}`, `${Math.round(b.used * 100)}%`, b.remaining < 0 ? `${money(-b.remaining)} over` : `${money(b.remaining)} left`, plural(b.count, 'transaction')]
            return (
              <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={`Options for ${b.category} budget`} accessibilityValue={details(...state)} onPress={() => setMenu(b)} style={{ paddingVertical: 10, gap: 6 }}>
                <Text style={{ color: colors.foreground, fontWeight: '600' }}>{b.category}</Text>
                <Txt variant="small" muted>{state.join(' · ')}</Txt>
                <ProgressBar value={b.used * 100} color={tone(b.level)} label={`${b.category} budget used`} />
              </Pressable>
            )
          })}
        {missing.length ? <Button title={`Copy last month's (${missing.length})`} variant="ghost" loading={copying} onPress={() => copy(missing)} /> : null}
        <Button title="＋ Category budget" variant="ghost" onPress={() => setPicking(true)} />
      </>)}
      <Sheet visible={picking} title="Choose a category" onClose={() => setPicking(false)}>
        <ChipGroup label="Category" value="" options={free.map((c) => ({ value: c, label: c }))}
          onChange={(category) => { setPicking(false); afterSheetClose(() => setEditing({ category, month: month! })) }} />
      </Sheet>
      <ActionSheet visible={!!menu} title={menu ? `${menu.category} budget` : ''} onClose={() => setMenu(null)} actions={menu ? [
        { label: 'Edit', onPress: () => setEditing({ ...menu, month: month! }) },
        { label: 'Remove', destructive: true, onPress: async () => { if (await confirm(`Remove the ${menu.category} budget?`, 'Transactions stay as they are.')) remove(menu.id) } },
      ] : []} />
      <AmountSheet visible={!!editing} title={editing ? `${editing.category} budget` : ''} description={editing ? `Applies to ${fmtDay(editing.month, 'MMMM yyyy')} only.` : undefined}
        label="Monthly budget" initial={editing?.allocated ? paiseToInput(editing.allocated) : ''} submitLabel="Save budget" errorText="Enter an amount greater than 0."
        onSubmit={(p, unchanged) => (unchanged ? null : api.setMonthBudget(editing!.month, p, editing!.category))} onClose={() => setEditing(null)} />
    </Card>
  )
}
