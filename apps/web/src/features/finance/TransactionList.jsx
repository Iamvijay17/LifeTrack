import { useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Copy, Pencil, PiggyBank, Repeat, Trash2, Wallet } from 'lucide-react'
import { AnimatePresence, ease, m } from '@/components/motion/primitives'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select } from '@/components/ui/form'
import { ShowMore } from '@/components/shared/ShowMore'
import { Badge } from '@/components/ui/misc'
import { Menu } from '@/components/ui/menu'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { SORTS } from '@/domain/finance'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'

// Expenses are the normal case, so their badges stay neutral: a list of red tags reads as a list of problems.
const TYPE_TONE = { income: 'success', expense: 'neutral', savings: 'primary' }
const AMOUNT_CLASS = { income: 'text-success', expense: 'text-foreground', savings: 'text-mod-text' }
const SIGN = { income: '+', expense: '−', savings: '' }
const PAGE = 100
export const LIST_ID = 'finance-transactions'
const TYPE_ICON = {
  income: { icon: ArrowDownLeft, cls: 'bg-success/15 text-success' },
  expense: { icon: ArrowUpRight, cls: 'bg-muted text-muted-foreground' },
  savings: { icon: PiggyBank, cls: 'bg-violet-500/15 text-violet-500' },
}

/** Consecutive transactions on the same date, as [{ date, rows }]. */
function byDay(rows) {
  const out = []
  for (const t of rows) {
    if (out.at(-1)?.date === t.txn_date) out.at(-1).rows.push(t)
    else out.push({ date: t.txn_date, rows: [t] })
  }
  return out
}

function TransactionRow({ t, money, date, onEdit, onDuplicate, onDelete, ctxProps }) {
  const TypeIcon = TYPE_ICON[t.type].icon
  return (
    <m.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -12, transition: { duration: 0.14 } }}
      transition={{ duration: 0.2, ease: ease.out }}
      className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/30 md:px-5"
      {...ctxProps}
    >
      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', TYPE_ICON[t.type].cls)}>
        <TypeIcon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{t.note || t.category}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <Badge tone={TYPE_TONE[t.type]}>{t.category}</Badge>
          {date && <span>{date}</span>}
          {t.payment_method && t.payment_method !== 'Other' && <span>{t.payment_method}</span>}
          {t.recurring_date && (
            <span className="inline-flex items-center gap-1">
              <Repeat className="h-3 w-3" aria-hidden />
              Recurring
            </span>
          )}
        </p>
      </div>
      <span className={cn('text-sm font-semibold tabular-nums', AMOUNT_CLASS[t.type])}>
        {SIGN[t.type]}
        {money(t.amount_paise)}
      </span>
      <Menu
        label="Transaction actions"
        items={[
          { label: 'Edit', icon: Pencil, onClick: () => onEdit(t) },
          { label: 'Duplicate', icon: Copy, onClick: () => onDuplicate(t) },
          { label: 'Delete', icon: Trash2, danger: true, onClick: () => onDelete(t) },
        ]}
      />
    </m.li>
  )
}

/**
 * The transactions that match the page's dates and filters, already in `sort` order. `total` is how many the dates hold before
 * filtering. Long lists are drawn a page at a time; selecting still reaches all of `rows`.
 */
export function TransactionList({ rows, total, sort, onSort, withYear, money, onAdd, onClear, onEdit, onDuplicate, rowProps }) {
  const [limit, setLimit] = useState(PAGE)
  const shown = useMemo(() => rows.slice(0, limit), [rows, limit])
  // Date order is grouped under day headings; any other order shows each row's date on the row.
  const byDate = sort === 'newest' || sort === 'oldest'
  const days = useMemo(() => (byDate ? byDay(shown) : [{ date: null, rows: shown }]), [shown, byDate])
  const removeTxn = useConfirmedDelete('transactions', 'Transaction deleted')
  const askDelete = (t) => removeTxn(t.id, { title: 'Delete this transaction?', description: `${money(t.amount_paise)} · ${t.category}` })
  const heading = withYear ? 'EEE, d MMM yyyy' : 'EEE, d MMM'

  return (
    <Card id={LIST_ID} className="scroll-mt-20">
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle>Transactions</CardTitle>
          {total > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="transaction-count">
              {rows.length === total ? plural(total, 'transaction') : `${rows.length} of ${plural(total, 'transaction')}`}
            </p>
          )}
        </div>
        <div className="w-44">
          <Select aria-label="Sort by" value={sort} onChange={(e) => onSort(e.target.value)}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      </CardHeader>
      <CardContent className="p-0 pt-3">
        {total === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Wallet}
              title="No transactions for these dates"
              description="Log expenses as they happen — it takes a few seconds."
              action={
                <Button size="sm" onClick={onAdd}>
                  Add a transaction
                </Button>
              }
            />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-6 text-sm text-muted-foreground">
            <p>No transactions match these filters.</p>
            <Button variant="outline" size="sm" onClick={onClear}>
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="pb-1">
            {days.map(({ date, rows: group }) => (
              <section key={date ?? 'all'}>
                {date && (
                  <h3 className="lt-eyebrow border-y border-border/70 bg-surface-2/60 px-4 py-1.5 text-[10px] md:px-5">
                    {fmtDay(date, heading)}
                  </h3>
                )}
                <ul className="divide-y divide-border/70">
                  <AnimatePresence initial={false}>
                    {group.map((t) => (
                      <TransactionRow
                        key={t.id}
                        t={t}
                        money={money}
                        date={byDate ? null : fmtDay(t.txn_date, withYear ? 'd MMM yyyy' : 'd MMM')}
                        onEdit={onEdit}
                        onDuplicate={onDuplicate}
                        onDelete={askDelete}
                        ctxProps={rowProps?.(t)}
                      />
                    ))}
                  </AnimatePresence>
                </ul>
              </section>
            ))}
            <ShowMore more={rows.length - shown.length} step={PAGE} onClick={() => setLimit((n) => n + PAGE)} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
