import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, Plus } from 'lucide-react'
import { SelectionBar, useContextMenu, usePageContextMenu, useSelection } from '@/components/context-menu'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/misc'
import { useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useWhileOpen } from '@/hooks/useWhileOpen'
import {
  DEFAULT_PERIOD,
  activeFilterCount,
  budgetMonthOf,
  change,
  filterTransactions,
  inPeriod,
  monthPeriod,
  resolveBudget,
  resolvePeriod,
  summarize,
  totals,
  transactionStats,
  trendWindow,
} from '@/domain/finance'
import { fmtDay, monthKey, monthStart } from '@/lib/dates'
import { lazyFile } from '@/lib/lazyFile'
import { formatMoney } from '@/lib/money'
import { download, toCsv, txColumns } from '@/services/csv'
import { financePageItems, transactionBulkItems, transactionItems } from './contextMenu'
import { PeriodNav } from './PeriodNav'
import { FilterBar, FilterToggle } from './FilterBar'
import { FilteredSummary } from './FilteredSummary'
import { CategoryBudgets } from './CategoryBudgets'
import { EMPTY_FILTERS, toQuery } from './filterState'
import { FinanceStats } from './FinanceStats'
import { BillsView } from './BillsView'
import { BudgetAlert } from './BudgetAlert'
import { FinanceCharts, drawings } from './FinanceCharts'
import { RecurringRules } from './RecurringRules'
import { SavingsGoals } from './SavingsGoals'
import { LIST_ID, TransactionList } from './TransactionList'

// The forms bring the validation library, which the page does not wait for.
const TransactionDialog = lazyFile(() => import('./TransactionDialog')).dialog('TransactionDialog')
const BudgetDialog = lazyFile(() => import('./BudgetDialog')).dialog('BudgetDialog')

const VIEWS = [
  { value: 'overview', label: 'Overview' },
  { value: 'bills', label: 'Bills & subscriptions' },
]

export default function FinancePage() {
  const today = useToday()
  const { settings } = useSettings()
  const money = (paise, opts) => formatMoney(paise, settings.currency, opts)
  const { data, loading, error, refetch } = useTables('transactions', 'budgets')
  // The dates and the filters are separate, so moving between months keeps the filters.
  const [period, setPeriod] = useState(DEFAULT_PERIOD)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sort, setSort] = useState('newest')
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'bills' ? 'bills' : 'overview'
  // Deep link from global search: /finance?month=yyyy-MM-01. The filters are cleared so the linked transaction is not hidden.
  useEffect(() => {
    const target = params.get('month')
    if (!target) return
    setPeriod(monthPeriod(target, today))
    setFilters(EMPTY_FILTERS)
    setParams({}, { replace: true })
  }, [params, setParams, today])
  useEffect(() => drawings.prefetch(), []) // while the transactions are read
  const [txnDialog, setTxnDialog] = useState({ open: false, txn: null, type: 'expense' })
  const [budgetOpen, setBudgetOpen] = useState(false)

  const all = data.transactions
  const weekStartsOn = Number(settings.week_starts_on ?? 1)
  const resolved = useMemo(() => resolvePeriod(period, today, { weekStartsOn, transactions: all }), [period, today, weekStartsOn, all])
  const typed = useDeferredValue(filters) // typing in the search box stays quick on long histories
  const query = useMemo(() => toQuery(typed), [typed])
  const filtering = activeFilterCount(query) > 0
  const activeCount = activeFilterCount(toQuery(filters))

  const periodTx = useMemo(() => inPeriod(all, resolved), [all, resolved])
  const rows = useMemo(() => filterTransactions(periodTx, query, sort), [periodTx, query, sort])
  const stats = useMemo(() => transactionStats(rows), [rows])
  const trend = useMemo(() => trendWindow(resolved), [resolved])
  const trendRows = useMemo(() => filterTransactions(inPeriod(all, trend), query), [all, trend, query])
  // A running period is compared with the same number of days before it, so only the days up to today count on this side.
  const changes = useMemo(() => {
    const prev = resolved.previous
    if (!prev) return null
    const now = totals(prev.partial ? rows.filter((t) => t.txn_date <= today) : rows)
    const before = totals(filterTransactions(inPeriod(all, prev), query))
    return Object.fromEntries(['income', 'expense', 'savings'].map((k) => [k, change(now[k], before[k])]))
  }, [resolved, rows, all, query, today])

  // Budgets are monthly and count all of the month's spending, whatever is filtered.
  const budgetMonth = budgetMonthOf(resolved)
  const month = budgetMonth ?? monthStart(today)
  const budget = resolveBudget(data.budgets, month, settings.monthly_budget_paise)
  const dialogMonth = useWhileOpen(budgetOpen, month)
  const dialogBudget = resolveBudget(data.budgets, dialogMonth, settings.monthly_budget_paise)
  const monthSum = useMemo(() => summarize(all, monthKey(month), budget.paise), [all, month, budget.paise])
  const sum = budgetMonth
    ? { ...stats, budget: monthSum.budget, remaining: monthSum.remaining, budgetUsed: monthSum.budgetUsed }
    : { ...stats, budget: 0, remaining: null, budgetUsed: null }
  const wholeMonth = resolved.unit === 'month' && resolved.from === budgetMonth
  const budgetNote =
    filtering || !wholeMonth ? `All spending in ${fmtDay(month, 'MMMM')}${filtering ? ', filters not applied' : ''}` : undefined
  // Choices offered: what these dates hold, plus anything already ticked.
  const categories = useMemo(
    () => [...new Set([...periodTx.map((t) => t.category), ...filters.categories])].sort((a, b) => a.localeCompare(b)),
    [periodTx, filters.categories],
  )
  const clearFilters = () => setFilters(EMPTY_FILTERS)

  const addTransaction = (type = 'expense') => setTxnDialog({ open: true, txn: null, copyOf: null, type })
  const editTransaction = (txn) => setTxnDialog({ open: true, txn, type: txn.type })
  const duplicateTransaction = (txn) => setTxnDialog({ open: true, txn: null, copyOf: txn, type: txn.type })
  const exportCsv = () => download('lifetrack-transactions.csv', toCsv(data.transactions, txColumns(settings.currency)))
  const exportFiltered = () => download('lifetrack-transactions-filtered.csv', toCsv(rows, txColumns(settings.currency)))
  const menu = useContextMenu()
  const sel = useSelection(useMemo(() => rows.map((t) => t.id), [rows]))
  const bulk = (ids) => {
    const chosen = new Set(ids)
    return transactionBulkItems(
      rows.filter((t) => chosen.has(t.id)),
      { transactions: data.transactions, currency: settings.currency },
    )
  }
  usePageContextMenu(() => financePageItems({ add: addTransaction, exportCsv, hasTransactions: data.transactions.length > 0 }))
  const rowProps = (t) => ({
    ...sel.itemProps(t.id),
    ...menu.bind(
      () => {
        const ids = sel.targets(t.id)
        return ids.length > 1
          ? bulk(ids)
          : transactionItems(t, {
              money,
              transactions: data.transactions,
              onEdit: editTransaction,
              onDuplicate: duplicateTransaction,
              select: sel.add,
            })
      },
      { label: `Actions for ${t.note || t.category}` },
    ),
  })
  return (
    <>
      <PageHeader
        inline
        title="Finance"
        description="Income, spending and savings at a glance."
        actions={
          <>
            <Button variant="outline" size="sm" disabled={!data.transactions.length} onClick={exportCsv}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button onClick={() => addTransaction()}>
              <Plus className="h-4 w-4" />
              Add
            </Button>
          </>
        }
      />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <Segmented
          aria-label="Finance view"
          value={view}
          onChange={(v) => setParams(v === 'bills' ? { view: v } : {}, { replace: true })}
          options={VIEWS}
        />
        {view === 'overview' && <FilterToggle open={filtersOpen} active={activeCount} onToggle={() => setFiltersOpen((o) => !o)} />}
      </div>
      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
        {view === 'bills' ? (
          <BillsView money={money} transactions={all} today={today} />
        ) : (
          <div className="space-y-5">
            <PeriodNav period={period} resolved={resolved} onChange={setPeriod} />
            {/* The filters narrow the figures and charts too, so they open above them, but only when asked for. */}
            {filtersOpen && <FilterBar filters={filters} onChange={setFilters} onClear={clearFilters} categories={categories} />}
            {filtering && (
              <FilteredSummary
                stats={stats}
                total={periodTx.length}
                periodLabel={resolved.label}
                money={money}
                onExport={exportFiltered}
                onClear={filtersOpen ? undefined : clearFilters} // the open filter bar has its own
                onShowList={() => document.getElementById(LIST_ID)?.scrollIntoView({ block: 'start' })}
              />
            )}
            <FinanceStats
              sum={sum}
              expenseCount={rows.filter((t) => t.type === 'expense').length}
              isOverride={budget.isOverride}
              money={money}
              onEditBudget={() => setBudgetOpen(true)}
              changes={changes}
              previous={resolved.previous}
              budgetNote={budgetNote}
              noBudgetMonth={!budgetMonth}
            />
            {budgetMonth && <BudgetAlert sum={monthSum} money={money} onEdit={() => setBudgetOpen(true)} />}
            <FinanceCharts
              stats={stats}
              rows={rows}
              period={resolved}
              trendRows={trendRows}
              trend={trend}
              today={today}
              money={money}
              weekStartsOn={weekStartsOn}
            />
            <CategoryBudgets budgets={data.budgets} transactions={all} month={budgetMonth} overallPaise={budget.paise} money={money} />
            <SavingsGoals money={money} />
            <RecurringRules money={money} transactions={data.transactions} today={today} />
            <TransactionList
              key={JSON.stringify([period, query, sort])} // a different view starts at its first page
              rows={rows}
              total={periodTx.length}
              sort={sort}
              onSort={setSort}
              withYear={resolved.from.slice(0, 4) !== resolved.to.slice(0, 4)}
              money={money}
              onAdd={() => addTransaction()}
              onClear={clearFilters}
              onEdit={editTransaction}
              onDuplicate={duplicateTransaction}
              rowProps={rowProps}
            />
          </div>
        )}
      </DataGate>
      {view === 'overview' && <SelectionBar selection={sel} noun="transaction" build={() => bulk([...sel.selected])} />}
      <TransactionDialog
        open={txnDialog.open}
        txn={txnDialog.txn}
        copyOf={txnDialog.copyOf}
        transactions={data.transactions}
        defaultType={txnDialog.type}
        today={today}
        onOpenChange={(o) => setTxnDialog((d) => ({ ...d, open: o }))}
      />
      <BudgetDialog
        open={budgetOpen}
        onOpenChange={setBudgetOpen}
        month={dialogMonth}
        currentPaise={dialogBudget.paise}
        own={dialogBudget.isOverride}
      />
    </>
  )
}
