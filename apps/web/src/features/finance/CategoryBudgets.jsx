import { useState } from 'react'
import { Copy, Pencil, Plus, Target, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Menu } from '@/components/ui/menu'
import { Progress } from '@/components/ui/misc'
import { budgetsToCopy, categoryBudgets } from '@/domain/finance'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { useWhileOpen } from '@/hooks/useWhileOpen'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'
import { lazyFile } from '@/lib/lazyFile'
import { copyBudgets } from '@/services/api'

const CategoryBudgetDialog = lazyFile(() => import('./CategoryBudgetDialog')).dialog('CategoryBudgetDialog')
const TONE = { ok: 'success', warning: 'warning', danger: 'danger' }

/**
 * The month's budget per category. Counts every expense of the month whatever the page is filtered to, and stays apart from the
 * overall budget. `month` is a first-of-month date, or null when the dates on screen span several months.
 */
export function CategoryBudgets({ budgets, transactions, month, overallPaise, money }) {
  const [dlg, setDlg] = useState({ open: false, budget: null })
  const dialogMonth = useWhileOpen(dlg.open, month)
  const remove = useConfirmedDelete('budgets', 'Budget removed')
  const [copy, copying] = useAction(copyBudgets, { success: 'Budgets copied' })
  const rows = month ? categoryBudgets(budgets, transactions, month) : []
  const missing = month ? budgetsToCopy(budgets, month) : []
  const allocated = rows.reduce((a, r) => a + r.allocated, 0)
  const spent = rows.reduce((a, r) => a + r.spent, 0)
  const add = () => setDlg({ open: true, budget: null })

  return (
    <Card data-testid="category-budgets">
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle>Category budgets{month ? ` · ${fmtDay(month, 'MMMM yyyy')}` : ''}</CardTitle>
          {rows.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {money(spent)} spent of {money(allocated)} across {plural(rows.length, 'category')}
            </p>
          )}
        </div>
        {month && (
          <div className="flex flex-wrap gap-2">
            {missing.length > 0 && (
              <Button variant="ghost" size="sm" loading={copying} onClick={() => copy(missing)}>
                <Copy className="h-4 w-4" aria-hidden />
                Copy last month&apos;s ({missing.length})
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={add}>
              <Plus className="h-4 w-4" aria-hidden />
              Budget
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {!month ? (
          <p className="text-sm text-muted-foreground">Budgets are monthly. Choose a single month to see them.</p>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Target}
            title="No category budgets"
            description="Give Food, Travel or any other category its own limit for this month."
            action={
              <Button size="sm" onClick={add}>
                Add a category budget
              </Button>
            }
          />
        ) : (
          <>
            {overallPaise > 0 && allocated > overallPaise && (
              <p role="status" className="mb-3 text-xs text-warning">
                Category budgets add up to {money(allocated - overallPaise)} more than the overall budget of {money(overallPaise)}.
              </p>
            )}
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {rows.map((b) => (
                <li key={b.id} className="rounded-lg border border-border bg-surface-2/50 p-3.5" data-testid="category-budget">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{b.category}</p>
                      <p className="text-xs text-muted-foreground">
                        {money(b.spent)} of {money(b.allocated)} · {plural(b.count, 'transaction')}
                      </p>
                    </div>
                    <Menu
                      label={`Actions for ${b.category} budget`}
                      items={[
                        { label: 'Edit', icon: Pencil, onClick: () => setDlg({ open: true, budget: b }) },
                        {
                          label: 'Remove',
                          icon: Trash2,
                          danger: true,
                          onClick: () =>
                            remove(b.id, {
                              title: `Remove the ${b.category} budget?`,
                              description: 'Transactions stay as they are.',
                              confirmLabel: 'Remove',
                            }),
                        },
                      ]}
                    />
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <Progress value={Math.min(100, b.used * 100)} tone={TONE[b.level]} label={`${b.category} budget used`} />
                    <span className="w-12 text-right text-xs font-medium tabular-nums">{Math.round(b.used * 100)}%</span>
                  </div>
                  <p className={b.level === 'danger' ? 'mt-1 text-xs text-danger' : 'mt-1 text-xs text-muted-foreground'}>
                    {b.remaining < 0 ? `${money(-b.remaining)} over budget` : `${money(b.remaining)} left`}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
      {dialogMonth && (
        <CategoryBudgetDialog
          open={dlg.open}
          budget={dlg.budget}
          month={dialogMonth}
          taken={categoryBudgets(budgets, transactions, dialogMonth).map((r) => r.category)}
          transactions={transactions}
          onOpenChange={(o) => setDlg((d) => ({ ...d, open: o }))}
        />
      )}
    </Card>
  )
}
