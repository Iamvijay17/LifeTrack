import { useEffect, useMemo, useState } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { asLabel, compareNames, fmtDay, formatMoney, monthStart, paiseToInput, plural } from '@lifetrack/utils'
import { chartPalette } from '@lifetrack/design-tokens'
import { isBill } from '@lifetrack/core/bills'
import { frequencyLabel, ruleSchedule, ruleStatus, ruleTitle, sortRules } from '@lifetrack/core/recurring'
import { DEFAULT_PERIOD, activeFilterCount, bucketSeries, bucketUnit, budgetAlert, budgetForMonth, budgetMonthOf, budgetTone, change, filterTransactions, financeMonth, inPeriod, monthPeriod, resolvePeriod, savingsGoalPercent, savingsShareOfIncome, shiftPeriod, signFor, totals, transactionStats, trendWindow, TYPE_TONE } from '@lifetrack/core/finance'
import { api, store } from '../../../src/data/client'
import { useTable } from '../../../src/data/useTable'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTables } from '../../../src/hooks/useTables'
import { useSettings } from '../../../src/hooks/useSettings'
import { useToday } from '../../../src/hooks/useToday'
import { useWhileOpen } from '../../../src/hooks/useWhileOpen'
import { useAction } from '../../../src/hooks/useAction'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { AmountSheet, RecurringRuleForm, SavingsGoalForm, TransactionForm } from '../../../src/features/finance/forms'
import { Bills } from '../../../src/features/finance/Bills'
import { CategoryBudgets } from '../../../src/features/finance/CategoryBudgets'
import { EMPTY_FILTERS, FilterSheet, toQuery } from '../../../src/features/finance/FilterSheet'
import { FilteredSummary } from '../../../src/features/finance/FilteredSummary'
import { BarChart, DonutChart, GroupedBarChart } from '../../../src/ui/charts'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, EmptyState, ProgressBar, Segmented, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { details } from '../../../src/ui/details'
import { AnimatedNumber, Hero } from '../../../src/ui/motion'
import { Button, Card, Field, Txt } from '../../../src/ui'
import { BannerSlot } from '../../../src/features/smart/BannerSlot'
import { showSmartToast } from '../../../src/features/smart/SmartToast'
import type { RowOf } from '../../../src/data/rows'
import type { MoneyStats, Period } from '../../../src/lib/coreTypes'
import { usePagePart, useToTop } from '../../../src/lib/toTop'

const PAGE = 40
type TxType = 'expense' | 'income' | 'savings'

export default function Finance() {
  const page = useToTop('finance')
  const list = usePagePart(page)
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  // A bill notification opens this tab on ?view=bills. The tab stays mounted, so the request is used once and cleared: the next one must be news again.
  const router = useRouter()
  const asked = useLocalSearchParams<{ view?: string }>()?.view
  const [view, setView] = useState<'overview' | 'bills'>(asked === 'bills' ? 'bills' : 'overview')
  useEffect(() => { if (asked === 'bills') { setView('bills'); router.setParams({ view: undefined }) } }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps -- only when it is asked, not when the router changes
  const money = (p: number, o?: { compact?: boolean }) => formatMoney(p, settings.currency, o)
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('transactions', 'budgets', 'savings_goals')
  // Read on its own: until migration 0008 is applied the table is missing, and that must not take the whole screen down.
  const ruleTable = useTable('recurring_rules')
  const { rows: ruleRows, refetch: refetchRules } = ruleTable
  const rules = useMemo(() => sortRules(ruleRows), [ruleRows])
  const [txForm, setTxForm] = useState<{ open: boolean; txn: RowOf<'transactions'> | null; type: TxType }>({ open: false, txn: null, type: 'expense' })
  const [txMenu, setTxMenu] = useState<RowOf<'transactions'> | null>(null)
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [goalForm, setGoalForm] = useState<{ open: boolean; goal: RowOf<'savings_goals'> | null }>({ open: false, goal: null })
  const [goalMenu, setGoalMenu] = useState<RowOf<'savings_goals'> | null>(null)
  const [funds, setFunds] = useState<RowOf<'savings_goals'> | null>(null)
  const [ruleForm, setRuleForm] = useState<{ open: boolean; rule: RowOf<'recurring_rules'> | null }>({ open: false, rule: null })
  const [ruleMenu, setRuleMenu] = useState<RowOf<'recurring_rules'> | null>(null)
  const [bill, setBill] = useState<string | null>(null) // to open on the Bills tab
  // The dates and the filters are separate, so moving between months keeps the filters.
  const [period, setPeriod] = useState(DEFAULT_PERIOD as { preset: string; shift: number; from: string; to: string })
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [sort, setSort] = useState('newest')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const changePeriod = (p: typeof period) => { setPeriod(p); setLimit(PAGE) }
  const changeFilters = (f: typeof filters) => { setFilters(f); setLimit(PAGE) }
  const clearFilters = () => changeFilters(EMPTY_FILTERS)
  useOpenRecord({ loading, unconfirmed, error, refetch }, {
    transaction: { rows: data.transactions, open: (r) => { setView('overview'); clearFilters(); changePeriod(monthPeriod(r.txn_date, today) as typeof period); setTxMenu(r) } },
    // What repeats is a bill when it is money out; income that repeats has its sheet on the overview.
    recurring: { rows: ruleRows, from: ruleTable, name: 'recurring transaction', open: (r) => { if (isBill(r)) { setView('bills'); setBill(r.id) } else { setView('overview'); setRuleMenu(r) } } },
  })

  const all = data.transactions
  const weekStartsOn = Number(settings.week_starts_on ?? 1)
  const resolved = useMemo((): Period => resolvePeriod(period, today, { weekStartsOn, transactions: all }), [period, today, weekStartsOn, all])
  const query = useMemo(() => toQuery(filters), [filters])
  const filtering = activeFilterCount(query) > 0
  const periodTx = useMemo(() => inPeriod(all, resolved), [all, resolved])
  const filtered = useMemo(() => filterTransactions(periodTx, query, sort), [periodTx, query, sort])
  const stats = useMemo(() => transactionStats(filtered) as MoneyStats, [filtered])
  const trend = useMemo(() => trendWindow(resolved), [resolved])
  const trendSeries = useMemo(() => bucketSeries(filterTransactions(inPeriod(all, trend), query), trend, { unit: bucketUnit(trend) === 'year' ? 'year' : 'month' }), [all, trend, query])
  // A period that is still running stops at today, unless something is already dated later.
  const spread = useMemo(() => {
    const upto = resolved.from <= today && today < resolved.to ? filtered.reduce((l: string, t: RowOf<'transactions'>) => (t.txn_date > l ? t.txn_date : l), today) : resolved.to
    return bucketSeries(filtered, { from: resolved.from, to: upto }, { weekStartsOn })
  }, [filtered, resolved, today, weekStartsOn])
  // A running period is compared with the same number of days before it, so only the days up to today count on this side.
  const expenseChange = useMemo(() => {
    const prev = resolved.previous
    if (!prev) return null
    const now = totals(prev.partial ? filtered.filter((t) => t.txn_date <= today) : filtered)
    return change(now.expense, totals(filterTransactions(inPeriod(all, prev), query)).expense)
  }, [resolved, filtered, all, query, today])

  // Budgets are monthly and count all of the month's spending, whatever is filtered.
  const budgetMonth: string | null = budgetMonthOf(resolved)
  const m = budgetMonth ?? monthStart(today)
  const fin = useMemo(() => financeMonth({ transactions: all, budgets: data.budgets, defaultBudget: settings.monthly_budget_paise, month: m, today }), [all, data.budgets, settings.monthly_budget_paise, m, today])
  // The budget sheet stays with the month it was opened for, also when that month ends meanwhile.
  const sheetMonth = useWhileOpen(budgetOpen, m)
  const sheetOwn = data.budgets.find((b) => b.month === sheetMonth && b.category === '')
  const sheetBudget = budgetForMonth(data.budgets, sheetMonth, settings.monthly_budget_paise)
  const sum = stats
  const breakdown = stats.categories
  const categories = useMemo(() => [...new Set<string>([...periodTx.map((t) => t.category), ...filters.categories])].sort(compareNames), [periodTx, filters.categories])
  const showDate = resolved.from.slice(0, 4) !== resolved.to.slice(0, 4) ? 'EEE, d MMM yyyy' : 'EEE, d MMM'
  const noun = stats.basis === 'expense' ? 'spending' : stats.basis
  // At most 16 bars fit a phone: neighbouring days are added together, never skipped.
  const spreadBars = useMemo(() => {
    const size = Math.max(1, Math.ceil(spread.length / 16))
    return Array.from({ length: Math.ceil(spread.length / size) }, (_, i) => {
      const chunk = spread.slice(i * size, (i + 1) * size)
      return { label: chunk[0].label, value: Math.round(chunk.reduce((a, x) => a + x[stats.basis], 0) / 100) }
    })
  }, [spread, stats.basis])
  const [del] = useRemove('transactions')
  // A copy dated today; a copy of a recurring charge is an ordinary transaction.
  const [duplicate] = useAction(async (t: RowOf<'transactions'>) => {
    const { id } = await store.insert('transactions', { type: t.type, amount_paise: t.amount_paise, category: t.category, txn_date: today, payment_method: t.payment_method ?? 'Other', note: t.note ?? '' })
    showSmartToast({ id: `txn:${id}`, tone: 'success', title: 'Added again for today', description: `${t.note || t.category}, ${signFor(t.type)}${money(t.amount_paise)}`, dedupeMs: 0, action: { label: 'Undo', onPress: () => { void del(id) } } })
  })
  const [delGoal] = useRemove('savings_goals')
  const [delRule] = useRemove('recurring_rules')
  const [toggleRule] = useAction((r: RowOf<'recurring_rules'>) => api.toggleRecurringRule(r, today))
  const month = fin.summary
  const used = budgetMonth ? month.budgetUsed : null
  const alert = budgetMonth ? budgetAlert(month) : null
  const toneKey = budgetTone(used) as 'primary' | 'success' | 'warning' | 'danger'
  const pal = chartPalette
  const series = [{ name: 'Income', color: colors.success }, { name: 'Expenses', color: colors.danger }, { name: 'Savings', color: colors.primary }]
  const g = goalMenu, t = txMenu, r = ruleMenu
  const left = !budgetMonth ? '—' : month.remaining == null ? 'No budget' : money(month.remaining)
  const leftOf = !budgetMonth ? 'Budgets are monthly: pick one month' : month.budget ? `of ${money(month.budget)}${fin.overall ? '' : ' (default)'}${filtering ? ' · all spending' : ''}` : null

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView ref={page} refreshControl={pullToRefresh(refreshing, () => { refetch(); refetchRules() })} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <BannerSlot />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Txt variant="title">Finance</Txt>
          <Button title="＋ Add" onPress={() => setTxForm({ open: true, txn: null, type: 'expense' })} />
        </View>
        <Segmented value={view} options={[{ value: 'overview', label: 'Overview' }, { value: 'bills', label: 'Bills & subscriptions' }]} onChange={setView} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          {view === 'bills' ? <Bills transactions={all} today={today} money={money} openId={bill} onOpened={() => setBill(null)} /> : (<>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {resolved.canShift ? <Button title="‹" accessibilityLabel="Previous period" variant="ghost" onPress={() => changePeriod(shiftPeriod(period, -1))} /> : null}
            <Text accessibilityLiveRegion="polite" style={{ flex: 1, textAlign: 'center', color: colors.foreground, fontWeight: '600' }}>{resolved.label}</Text>
            {resolved.canShift ? <Button title="›" accessibilityLabel="Next period" variant="ghost" onPress={() => changePeriod(shiftPeriod(period, 1))} /> : null}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}><Field label="Search" value={filters.q} onChangeText={(q) => changeFilters({ ...filters, q })} placeholder="Note, category…" autoCapitalize="none" /></View>
            <Button title={filtering ? `Filters (${activeFilterCount(query)})` : 'Filters'} variant="ghost" onPress={() => setFiltersOpen(true)} />
          </View>
          {period.preset !== 'this_month' || period.shift !== 0 ? <Button title="This month" variant="ghost" onPress={() => changePeriod(DEFAULT_PERIOD as typeof period)} /> : null}
          {filtering ? <FilteredSummary stats={stats} total={periodTx.length} periodLabel={resolved.label} money={money} onClear={clearFilters} onShowList={list.show} /> : null}
          <Hero>
            <Txt variant="small" muted>Expenses</Txt>
            <AnimatedNumber value={money(sum.expense)} style={{ color: colors.foreground, fontSize: 34, fontWeight: '700', letterSpacing: -1 }} />
            <Txt variant="small" muted>{plural(filtered.filter((t) => t.type === 'expense').length, 'transaction')}{expenseChange?.percent != null && resolved.previous ? ` · ${expenseChange.diff > 0 ? '▲' : '▼'} ${Math.abs(expenseChange.percent)}% vs ${fmtDay(resolved.previous.from, 'd MMM')} – ${fmtDay(resolved.previous.to, 'd MMM')}` : ''}</Txt>
            <View style={{ flexDirection: 'row', gap: 16, marginTop: 12 }}>
              <View style={{ flex: 1 }}>
                <Txt variant="small" muted>Income</Txt>
                <AnimatedNumber value={money(sum.income)} style={{ color: colors.success, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 }} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="small" muted>Savings</Txt>
                <AnimatedNumber value={money(sum.savings)} style={{ color: colors.secondary, fontSize: 18, fontWeight: '700', letterSpacing: -0.3 }} />
                {sum.income ? <Txt variant="small" muted>{savingsShareOfIncome(sum)}% of income</Txt> : null}
              </View>
            </View>
            <Txt variant="small" muted>Cash flow (income − expenses − savings): {money(sum.net)}</Txt>
          </Hero>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Edit monthly budget" accessibilityValue={details(budgetMonth && month.budget ? `${left} left ${leftOf}` : leftOf ?? left)} accessibilityState={{ disabled: !budgetMonth }} disabled={!budgetMonth} onPress={() => setBudgetOpen(true)} style={{ flexBasis: '100%', flexGrow: 1 }}>
              <StatTile label={`Budget left · ${fmtDay(m, 'MMMM')}`} value={left}
                sub={!leftOf ? 'Tap to set a monthly budget' : budgetMonth ? `${leftOf} · tap to edit` : leftOf}
                progress={used == null ? null : Math.min(100, used * 100)} tone={toneKey === 'success' || toneKey === 'warning' ? toneKey : undefined} />
            </Pressable>
          </View>

          {alert ? (
            <View accessibilityRole="alert" style={{ borderWidth: 1, borderColor: alert.level === 'danger' ? colors.danger : colors.warning, borderRadius: 8, padding: 12 }}>
              <Txt>{alert.level === 'danger' ? `You're ${money(alert.overBy ?? 0)} over this month's budget.` : `You've used ${alert.percent}% of this month's budget. ${money(alert.left ?? 0)} left.`}</Txt>
            </View>
          ) : null}

          <Card>
            <Txt variant="heading">{asLabel(noun)} by category</Txt>
            {breakdown.length === 0 ? <Txt muted>Nothing to show for these dates and filters.</Txt> : (<>
              <DonutChart slices={breakdown.map((b, i) => ({ label: b.key, value: b.paise, color: pal[i % pal.length] }))} centerLabel={money(stats.basisTotal, { compact: true })} summary={`${noun} by category: ${breakdown.map((b) => `${b.key} ${money(b.paise)}`).join(', ')}`} />
              {breakdown.slice(0, 6).map((b, i) => (
                <View key={b.key} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: pal[i % pal.length] }} /><Text style={{ color: colors.foreground }}>{b.key}</Text></View>
                  <Text style={{ color: colors.mutedForeground, fontVariant: ['tabular-nums'] }}>{money(b.paise)} · {Math.round(b.share * 100)}%</Text>
                </View>
              ))}
            </>)}
          </Card>
          <Card>
            <Txt variant="heading">{trendSeries.length === 6 ? 'Last 6 months' : 'Income and expenses over time'}</Txt>
            <GroupedBarChart data={trendSeries.slice(-12).map((s) => ({ label: s.label, values: [s.income, s.expense, s.savings] }))} series={series} summary={`Income, expenses, savings and cash flow: ${trendSeries.map((s) => `${s.label} income ${money(s.income)} expenses ${money(s.expense)} cash flow ${money(s.net)}`).join('; ')}`} />
          </Card>
          <Card>
            <Txt variant="heading">{asLabel(noun)} over time</Txt>
            <BarChart data={spreadBars} color={colors.danger} summary={`${noun} over time, total ${money(stats.basisTotal)}`} />
          </Card>
          <CategoryBudgets budgets={data.budgets} transactions={all} month={budgetMonth} money={money} />

          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Txt variant="heading">Savings goals</Txt>
              <Button title="＋ Goal" variant="ghost" onPress={() => setGoalForm({ open: true, goal: null })} />
            </View>
            {data.savings_goals.length === 0 ? <EmptyState title="No savings goals" description="Set a target — an emergency fund, a laptop, a trip — and track what you've put aside." action={{ label: 'Create a savings goal', onPress: () => setGoalForm({ open: true, goal: null }) }} />
              : data.savings_goals.map((sg) => {
                const pct = savingsGoalPercent(sg)
                const state = `${money(sg.saved_paise)} of ${money(sg.target_paise)}${sg.target_date ? ` · by ${fmtDay(sg.target_date, 'd MMM yyyy')}` : ''} · ${pct}%`
                return (
                  <Pressable key={sg.id} accessibilityRole="button" accessibilityLabel={`Options for ${sg.name}`} accessibilityValue={details(state)} onPress={() => setGoalMenu(sg)} style={{ paddingVertical: 10, gap: 6 }}>
                    <Text style={{ color: colors.foreground, fontWeight: '600' }}>{sg.name}</Text>
                    <Txt variant="small" muted>{state}</Txt>
                    <ProgressBar value={pct} color={pct >= 100 ? colors.success : colors.primary} label={`${sg.name} progress`} />
                  </Pressable>
                )
              })}
          </Card>

          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Txt variant="heading">Recurring</Txt>
              <Button title="＋ Rule" variant="ghost" onPress={() => setRuleForm({ open: true, rule: null })} />
            </View>
            {rules.length === 0 ? <EmptyState title="No recurring transactions" description="Add rent, EMI or a subscription once, and it's logged for you each time it falls due." action={{ label: 'Add a recurring rule', onPress: () => setRuleForm({ open: true, rule: null }) }} />
              : rules.map((rule) => {
                const status = ruleStatus(rule)
                return (
                  <Pressable key={rule.id} accessibilityRole="button" accessibilityLabel={`${ruleTitle(rule)}, ${signFor(rule.type)}${money(rule.amount_paise)}, ${frequencyLabel(rule.frequency)}. Options`} accessibilityValue={details(ruleSchedule(rule))} onPress={() => setRuleMenu(rule)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 56 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: status === 'active' ? colors.foreground : colors.mutedForeground, fontWeight: '500' }}>{ruleTitle(rule)}</Text>
                      <Txt variant="small" muted>{frequencyLabel(rule.frequency)} · {ruleSchedule(rule)}</Txt>
                    </View>
                    <Text style={{ color: colors.foreground, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{signFor(rule.type)}{money(rule.amount_paise)}</Text>
                  </Pressable>
                )
              })}
          </Card>

          <View ref={list.ref} collapsable={false}><Card>
            <Txt variant="heading">Transactions</Txt>
            <Txt variant="small" muted>{filtered.length === periodTx.length ? plural(periodTx.length, 'transaction') : `${filtered.length} of ${plural(periodTx.length, 'transaction')}`}</Txt>
            {periodTx.length === 0 ? <EmptyState title="No transactions for these dates" description="Log expenses as they happen — it takes a few seconds." action={{ label: 'Add a transaction', onPress: () => setTxForm({ open: true, txn: null, type: 'expense' }) }} />
              : filtered.length === 0 ? <Txt muted style={{ textAlign: 'center' }}>No transactions match these filters.</Txt>
              : (<>
                {filtered.slice(0, limit).map((tx) => (
                  <Pressable key={tx.id} accessibilityRole="button" accessibilityLabel={`${tx.note || tx.category}, ${signFor(tx.type)}${money(tx.amount_paise)}. Options`} accessibilityValue={details(fmtDay(tx.txn_date, showDate), tx.note && tx.category, tx.payment_method !== 'Other' && tx.payment_method, tx.recurring_date && 'recurring')} onPress={() => setTxMenu(tx)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 56 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '500' }}>{tx.note || tx.category}</Text>
                      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <Txt variant="small" muted>{fmtDay(tx.txn_date, showDate)}</Txt>
                        <Badge tone={TYPE_TONE[tx.type]}>{tx.category}</Badge>
                        {tx.payment_method && tx.payment_method !== 'Other' ? <Txt variant="small" muted>· {tx.payment_method}</Txt> : null}
                        {tx.recurring_date ? <Txt variant="small" muted>· Recurring</Txt> : null}
                      </View>
                    </View>
                    <Text style={{ color: tx.type === 'income' ? colors.success : tx.type === 'savings' ? colors.secondary : colors.foreground, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{signFor(tx.type)}{money(tx.amount_paise)}</Text>
                  </Pressable>
                ))}
                {filtered.length > limit ? <Button title={`Show more (${filtered.length - limit})`} variant="ghost" onPress={() => setLimit(limit + PAGE)} /> : null}
              </>)}
          </Card></View>
          </>)}
        </DataGate>
      </ScrollView>

      <ActionSheet visible={!!t} title={t ? `${signFor(t.type)}${money(t.amount_paise)} · ${t.category}` : ''} onClose={() => setTxMenu(null)} actions={t ? [
        { label: 'Edit', onPress: () => setTxForm({ open: true, txn: t, type: t.type }) },
        { label: 'Duplicate', onPress: () => duplicate(t) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this transaction?', `${money(t.amount_paise)} · ${t.category}`)) del(t.id) } },
      ] : []} />
      <ActionSheet visible={!!g} title={g?.name ?? ''} onClose={() => setGoalMenu(null)} actions={g ? [
        { label: 'Add funds', onPress: () => setFunds(g) },
        { label: 'Edit', onPress: () => setGoalForm({ open: true, goal: g }) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this savings goal?', g.name)) delGoal(g.id) } },
      ] : []} />
      <ActionSheet visible={!!r} title={r ? ruleTitle(r) : ''} onClose={() => setRuleMenu(null)} actions={r ? [
        { label: 'Pause', hidden: ruleStatus(r) !== 'active', onPress: () => toggleRule(r) },
        { label: 'Resume', hidden: ruleStatus(r) !== 'paused', onPress: () => toggleRule(r) },
        { label: 'Edit', onPress: () => setRuleForm({ open: true, rule: r }) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this recurring rule?', `${ruleTitle(r)}. Transactions it already added stay.`)) delRule(r.id) } },
      ] : []} />
      <RecurringRuleForm visible={ruleForm.open} rule={ruleForm.rule} today={today} onClose={() => setRuleForm({ open: false, rule: null })} />
      <TransactionForm visible={txForm.open} txn={txForm.txn} defaultType={txForm.type} today={today} onClose={() => setTxForm({ open: false, txn: null, type: 'expense' })} />
      <SavingsGoalForm visible={goalForm.open} goal={goalForm.goal} onClose={() => setGoalForm({ open: false, goal: null })} />
      <AmountSheet visible={!!funds} title={funds ? `Add to “${funds.name}”` : ''} description={funds ? `${money(funds.saved_paise)} of ${money(funds.target_paise)} saved` : undefined} label="Amount" submitLabel="Add" errorText="Enter an amount greater than 0." onSubmit={(p) => api.addSavingsFunds(funds!, p)} onClose={() => setFunds(null)} />
      <FilterSheet visible={filtersOpen} onClose={() => setFiltersOpen(false)} period={period} resolved={resolved} onPeriod={changePeriod} filters={filters} onFilters={changeFilters} onClear={clearFilters} sort={sort} onSort={(v) => { setSort(v); setLimit(PAGE) }} categories={categories} />
      <AmountSheet visible={budgetOpen} title={`Budget for ${fmtDay(sheetMonth, 'MMMM yyyy')}`} description="Overrides your default monthly budget for this month only." label="Monthly expense budget" initial={sheetBudget ? paiseToInput(sheetBudget) : ''} submitLabel="Save budget" allowZero errorText="Enter a valid amount, e.g. 25000" onSubmit={(p, unchanged) => (unchanged && sheetOwn ? null : api.setMonthBudget(sheetMonth, p))} onClose={() => setBudgetOpen(false)} />
    </SafeAreaView>
  )
}
