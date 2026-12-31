import { useMemo, useState } from 'react'
import { AlertTriangle, Ban, CalendarClock, Check, Pause, Pencil, Play, Plus, Receipt, Repeat, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { BILL_FILTERS, SUBSCRIPTION_CATEGORY, billGroups, billTotals, isBill, monthlyPaise, paidOn } from '@lifetrack/core/bills'
import { frequencyLabel, nextRecurringDate } from '@lifetrack/core/recurring'
import { useConfirm } from '@/components/shared/Confirm'
import { DataGate, EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, Segmented } from '@/components/ui/misc'
import { Menu } from '@/components/ui/menu'
import { useTable } from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'
import { lazyFile } from '@/lib/lazyFile'
import { cn } from '@/lib/utils'
import { cancelRecurringRule, payRecurring, restartRecurringRule, toggleRecurringRule } from '@/services/api'
import { Figure } from './FinanceStats'

const RecurringRuleDialog = lazyFile(() => import('./RecurringRuleDialog')).dialog('RecurringRuleDialog')
const DUE_TONE = { overdue: 'text-danger', today: 'text-warning', soon: 'text-foreground' }
const day = (d) => fmtDay(d, 'd MMM yyyy')

/** What the bills cost, normalised to a month and a year whatever they repeat on, and which one is next. */
function BillsSummary({ totals, next, money }) {
  return (
    <section className="lt-hero" aria-label="What your bills cost">
      <div className="grid grid-cols-2 divide-border/70 lg:grid-cols-4 lg:divide-x">
        <Figure
          icon={Receipt}
          tint="bg-rose-500/15 text-rose-500"
          label="A month"
          value={money(totals.monthly)}
          sub={plural(totals.count, 'active bill')}
        />
        <Figure
          icon={CalendarClock}
          tint="bg-rose-500/15 text-rose-500"
          label="A year"
          value={money(totals.yearly)}
          sub="At today’s amounts"
        />
        <Figure
          icon={Repeat}
          tint="bg-violet-500/15 text-violet-500"
          label="Subscriptions"
          value={money(totals.subscriptions.monthly)}
          sub={`${totals.subscriptions.count} active · ${money(totals.subscriptions.yearly)} a year`}
        />
        <Figure
          icon={AlertTriangle}
          tint="bg-warning/15 text-warning"
          label="Next bill"
          value={next ? money(next.rule.amount_paise) : '—'}
          sub={next ? `${next.title} · ${next.due}` : 'Nothing coming up'}
        />
      </div>
    </section>
  )
}

function BillRow({ bill, money, paying, onPay, items }) {
  const { rule, title, state, due, owed, subscription, canPay, lastPaid } = bill
  const running = state !== 'paused' && state !== 'ended'
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/30 md:px-5" data-testid="bill">
      <div className="min-w-0 flex-1">
        <p className={cn('truncate text-sm font-medium', !running && 'text-muted-foreground')}>{title}</p>
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
          <span className={cn('font-medium', DUE_TONE[state])}>{due}</span>
          <span aria-hidden className="max-sm:hidden">
            ·
          </span>
          <span>
            {frequencyLabel(rule.frequency)}
            {owed > 1 && ` · ${owed} charges waiting`}
            {running && rule.end_date && ` · until ${day(rule.end_date)}`}
            {lastPaid && ` · last paid for ${day(lastPaid)}`}
          </span>
          <Badge tone={subscription ? 'primary' : 'neutral'}>{subscription ? 'Subscription' : rule.category}</Badge>
        </p>
      </div>
      <div className="text-right">
        <p className="text-sm font-semibold tabular-nums">{money(rule.amount_paise)}</p>
        {rule.frequency !== 'monthly' && (
          <p className="text-xs tabular-nums text-muted-foreground">≈ {money(monthlyPaise(rule))} a month</p>
        )}
      </div>
      {canPay && (
        <Button
          variant="outline"
          size="sm"
          className="max-sm:order-last max-sm:w-full"
          disabled={paying}
          aria-label={`Mark ${title} as paid`}
          onClick={onPay}
        >
          <Check className="h-4 w-4" />
          Mark paid
        </Button>
      )}
      <Menu label={`Actions for ${title}`} items={items} />
    </li>
  )
}

/** Finance → Bills & subscriptions: the recurring expenses by due date, what they add up to, and recording a payment before the app does. */
export function BillsView({ money, transactions, today }) {
  const { rows, loading, error, refetch } = useTable('recurring_rules')
  const [filter, setFilter] = useState('all')
  const [dlg, setDlg] = useState({ open: false, rule: null, category: 'Bills' })
  const confirm = useConfirm()
  const totals = useMemo(() => billTotals(rows), [rows])
  const every = useMemo(() => billGroups(rows, transactions, today), [rows, transactions, today])
  const groups = useMemo(() => billGroups(rows, transactions, today, filter), [rows, transactions, today, filter])
  const next = every.filter((g) => ['overdue', 'soon', 'later'].includes(g.key))[0]?.rows[0]
  const hasBills = rows.some(isBill)

  const [toggle] = useAction((rule) => toggleRecurringRule(rule, today))
  const [cancel] = useAction((rule) => cancelRecurringRule(rule, today), { success: 'Bill cancelled' })
  const [restart] = useAction((rule) => restartRecurringRule(rule, today), { success: 'Bill restarted' })
  const [pay, paying] = useAction(async (rule) => {
    const { posted } = await payRecurring(rule, today)
    if (posted) toast.success('Payment recorded')
    else toast('That charge was already recorded, so nothing was added')
  })
  const remove = useConfirmedDelete('recurring_rules', 'Bill deleted')

  const add = () => setDlg({ open: true, rule: null, category: filter === 'subscriptions' ? SUBSCRIPTION_CATEGORY : 'Bills' })
  const askPay = async ({ rule, title }) => {
    const following = nextRecurringDate(rule.next_date, rule.frequency, rule.anchor_day)
    const ends = rule.end_date && following > rule.end_date
    const ok = await confirm({
      title: `Mark ${title} as paid?`,
      description: `Adds a ${money(rule.amount_paise)} expense dated ${day(paidOn(rule, today))} for the charge due ${day(rule.next_date)}. ${
        ends ? 'It was the last one.' : `The next one is due ${day(following)}.`
      }`,
      confirmLabel: 'Mark as paid',
      destructive: false,
    })
    if (ok) await pay(rule)
  }
  const askCancel = async ({ rule, title }) => {
    const ok = await confirm({
      title: `Cancel ${title}?`,
      description:
        'LifeTrack stops adding it and counting it. Payments already recorded stay. This does not cancel it with the company that bills you.',
      confirmLabel: 'Cancel bill',
      cancelLabel: 'Keep it',
    })
    if (ok) await cancel(rule)
  }
  const itemsFor = (bill) => {
    const { rule, title, state } = bill
    const running = state !== 'paused' && state !== 'ended'
    return [
      { label: 'Edit', icon: Pencil, onClick: () => setDlg({ open: true, rule, category: rule.category }) },
      { label: 'Pause', icon: Pause, hidden: !running, onClick: () => toggle(rule) },
      { label: 'Resume', icon: Play, hidden: state !== 'paused', onClick: () => toggle(rule) },
      { label: 'Restart', icon: RotateCcw, hidden: state !== 'ended', onClick: () => restart(rule) },
      { label: 'Cancel bill', icon: Ban, hidden: state === 'ended', onClick: () => askCancel(bill) },
      {
        label: 'Delete',
        icon: Trash2,
        danger: true,
        onClick: () => remove(rule.id, { title: 'Delete this bill?', description: `${title}. Transactions it already added stay.` }),
      },
    ]
  }

  return (
    <>
      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="list">
        <div className="space-y-5">
          {hasBills && <BillsSummary totals={totals} next={next} money={money} />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented aria-label="Show" value={filter} onChange={setFilter} options={BILL_FILTERS} />
            <Button size="sm" onClick={add}>
              <Plus className="h-4 w-4" />
              {filter === 'subscriptions' ? 'Add subscription' : 'Add bill'}
            </Button>
          </div>
          {groups.length === 0 ? (
            <Card>
              <CardContent>
                <EmptyState
                  icon={Receipt}
                  title={filter === 'subscriptions' ? 'No subscriptions' : 'No bills yet'}
                  description={
                    filter === 'subscriptions'
                      ? 'Add one here, or edit a bill and choose the Subscriptions category.'
                      : 'Add rent, electricity or a subscription once to see what is due and what it costs you a month.'
                  }
                />
              </CardContent>
            </Card>
          ) : (
            groups.map((g) => (
              <Card key={g.key}>
                <CardHeader>
                  <CardTitle className={cn(g.key === 'overdue' && 'text-danger')}>{g.label}</CardTitle>
                  <span className="text-xs tabular-nums text-muted-foreground">{g.rows.length}</span>
                </CardHeader>
                <CardContent className="p-0 pt-3">
                  <ul className="divide-y divide-border/70" aria-label={g.label}>
                    {g.rows.map((b) => (
                      <BillRow key={b.rule.id} bill={b} money={money} paying={paying} onPay={() => askPay(b)} items={itemsFor(b)} />
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))
          )}
          {hasBills && (
            <p className="text-xs text-muted-foreground">
              Bills are added to your transactions on their due date while LifeTrack is open. Mark one as paid to record it sooner; it is
              never added twice.
            </p>
          )}
        </div>
      </DataGate>
      <RecurringRuleDialog
        bill
        open={dlg.open}
        rule={dlg.rule}
        category={dlg.category}
        transactions={transactions}
        today={today}
        onOpenChange={(o) => setDlg((d) => ({ ...d, open: o }))}
      />
    </>
  )
}
