import { useEffect, useMemo, useState } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import { fmtDay } from '@lifetrack/utils'
import { BILL_FILTERS, SUBSCRIPTION_CATEGORY, billGroups, billTotals, isBill, monthlyPaise, paidOn } from '@lifetrack/core/bills'
import { frequencyLabel, nextRecurringDate } from '@lifetrack/core/recurring'
import { api } from '../../data/client'
import { useTable } from '../../data/useTable'
import { useAction } from '../../hooks/useAction'
import { useRemove } from '../../hooks/useRemove'
import { useTheme } from '../../providers/ThemeProvider'
import { ActionSheet } from '../../ui/Sheet'
import { confirm } from '../../ui/confirm'
import { Badge, DataGate, EmptyState, Segmented, StatTile } from '../../ui/controls'
import { Button, Card, Txt } from '../../ui'
import { RecurringRuleForm } from './forms'
import type { RowOf } from '../../data/rows'
import type { Bill, BillGroup } from '../../lib/coreTypes'

type Filter = 'all' | 'bills' | 'subscriptions'
const day = (d: string) => fmtDay(d, 'd MMM yyyy')

/**
 * Finance → Bills: the recurring expenses by due date, what they add up to, and recording a payment before the app does. The same rules as the web (core/bills.js).
 * `openId` opens that bill's sheet as a tap on it does; `onOpened` is called once it has.
 */
export function Bills({ transactions, today, money, openId, onOpened }: { transactions: RowOf<'transactions'>[]; today: string; money: (p: number) => string; openId?: string | null; onOpened?: () => void }) {
  const { colors } = useTheme()
  const { rows, loading, error, refetch } = useTable('recurring_rules')
  const [filter, setFilter] = useState<Filter>('all')
  const [form, setForm] = useState<{ open: boolean; rule: RowOf<'recurring_rules'> | null }>({ open: false, rule: null })
  const [menu, setMenu] = useState<Bill | null>(null)
  const totals = useMemo(() => billTotals(rows), [rows])
  const groups = useMemo((): BillGroup[] => billGroups(rows, transactions, today, filter), [rows, transactions, today, filter])
  const hasBills = rows.some(isBill)
  useEffect(() => {
    if (!openId || loading) return
    setFilter('all')
    setMenu((billGroups(rows, transactions, today) as BillGroup[]).flatMap((g) => g.rows).find((b) => b.rule.id === openId) ?? null)
    onOpened?.()
  }, [openId, loading]) // eslint-disable-line react-hooks/exhaustive-deps -- once per link, when the bills are there

  const [toggle] = useAction((rule: RowOf<'recurring_rules'>) => api.toggleRecurringRule(rule, today))
  const [cancel] = useAction((rule: RowOf<'recurring_rules'>) => api.cancelRecurringRule(rule, today))
  const [restart] = useAction((rule: RowOf<'recurring_rules'>) => api.restartRecurringRule(rule, today))
  const [remove] = useRemove('recurring_rules')
  const [pay, , paying] = useAction(async (rule: RowOf<'recurring_rules'>) => {
    const { posted } = await api.payRecurring(rule, today)
    if (!posted) Alert.alert('Already recorded', 'That charge was already recorded, so nothing was added.')
  })

  const askPay = async ({ rule, title }: Bill) => {
    const following = nextRecurringDate(rule.next_date, rule.frequency, rule.anchor_day) as string
    const after = rule.end_date && following > rule.end_date ? 'It was the last one.' : `The next one is due ${day(following)}.`
    if (await confirm(`Mark ${title} as paid?`, `Adds a ${money(rule.amount_paise)} expense dated ${day(paidOn(rule, today))} for the charge due ${day(rule.next_date)}. ${after}`, 'Mark as paid')) await pay(rule)
  }
  const askCancel = async ({ rule, title }: Bill) => {
    if (await confirm(`Cancel ${title}?`, 'LifeTrack stops adding it and counting it. Payments already recorded stay. This does not cancel it with the company that bills you.', 'Cancel bill')) await cancel(rule)
  }
  const dueColor = (state: string) => (state === 'overdue' ? colors.danger : state === 'today' ? colors.warning : colors.mutedForeground)
  const m = menu
  const running = m && m.state !== 'paused' && m.state !== 'ended'

  return (
    <DataGate loading={loading} error={error} onRetry={refetch}>
      <View style={{ gap: 14 }}>
        {hasBills ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <StatTile label="A month" value={money(totals.monthly)} sub={`${totals.count} active bill${totals.count === 1 ? '' : 's'}`} />
            <StatTile label="A year" value={money(totals.yearly)} sub="At today’s amounts" />
            <StatTile label="Subscriptions a month" value={money(totals.subscriptions.monthly)} sub={`${totals.subscriptions.count} active · ${money(totals.subscriptions.yearly)} a year`} />
          </View>
        ) : null}
        <Segmented value={filter} options={BILL_FILTERS as { value: Filter; label: string }[]} onChange={setFilter} />
        <Button title={filter === 'subscriptions' ? '＋ Add subscription' : '＋ Add bill'} variant="ghost" onPress={() => setForm({ open: true, rule: null })} />
        {groups.length === 0 ? (
          <Card>
            <EmptyState title={filter === 'subscriptions' ? 'No subscriptions' : 'No bills yet'} description={filter === 'subscriptions' ? 'Add one here, or edit a bill and choose the Subscriptions category.' : 'Add rent, electricity or a subscription once to see what is due and what it costs you a month.'} />
          </Card>
        ) : groups.map((g) => (
          <Card key={g.key}>
            <Txt variant="heading">{g.label}</Txt>
            {g.rows.map((b) => (
              <View key={b.rule.id} style={{ paddingVertical: 10, gap: 8 }}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${b.title}, ${money(b.rule.amount_paise)}, ${b.due}, ${frequencyLabel(b.rule.frequency)}. Options`} onPress={() => setMenu(b)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={{ color: b.state === 'paused' || b.state === 'ended' ? colors.mutedForeground : colors.foreground, fontWeight: '500' }}>{b.title}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Text style={{ color: dueColor(b.state), fontSize: 13, fontWeight: '500' }}>{b.due}</Text>
                      <Txt variant="small" muted>· {frequencyLabel(b.rule.frequency)}{b.owed > 1 ? ` · ${b.owed} charges waiting` : ''}</Txt>
                      <Badge tone={b.subscription ? 'primary' : 'neutral'}>{b.subscription ? 'Subscription' : b.rule.category}</Badge>
                    </View>
                    {b.lastPaid ? <Txt variant="small" muted>Last paid for {day(b.lastPaid)}</Txt> : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: colors.foreground, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{money(b.rule.amount_paise)}</Text>
                    {b.rule.frequency !== 'monthly' ? <Txt variant="small" muted>≈ {money(monthlyPaise(b.rule))} a month</Txt> : null}
                  </View>
                </Pressable>
                {b.canPay ? <Button title="Mark paid" accessibilityLabel={`Mark ${b.title} as paid`} variant="ghost" disabled={paying(b.rule.id)} onPress={() => askPay(b)} /> : null}
              </View>
            ))}
          </Card>
        ))}
        {hasBills ? <Txt variant="small" muted>Bills are added to your transactions on their due date while LifeTrack is open. Mark one as paid to record it sooner; it is never added twice.</Txt> : null}
      </View>

      <ActionSheet visible={!!m} title={m?.title ?? ''} onClose={() => setMenu(null)} actions={m ? [
        { label: 'Edit', onPress: () => setForm({ open: true, rule: m.rule }) },
        { label: 'Pause', hidden: !running, onPress: () => toggle(m.rule) },
        { label: 'Resume', hidden: m.state !== 'paused', onPress: () => toggle(m.rule) },
        { label: 'Restart', hidden: m.state !== 'ended', onPress: () => restart(m.rule) },
        { label: 'Cancel bill', hidden: m.state === 'ended', onPress: () => askCancel(m) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this bill?', `${m.title}. Transactions it already added stay.`)) remove(m.rule.id) } },
      ] : []} />
      <RecurringRuleForm bill category={filter === 'subscriptions' ? SUBSCRIPTION_CATEGORY : 'Bills'} visible={form.open} rule={form.rule} today={today} onClose={() => setForm({ open: false, rule: null })} />
    </DataGate>
  )
}
