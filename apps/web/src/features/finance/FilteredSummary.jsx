import { ArrowDown, Download, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/misc'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'

const BASIS = { expense: 'expense', income: 'income', savings: 'savings entry' }

function Fact({ label, value, sub }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-lg font-semibold tabular-nums">{value}</dd>
      {sub && <dd className="truncate text-xs text-muted-foreground">{sub}</dd>}
    </div>
  )
}

function Breakdown({ title, rows, money }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="space-y-2.5">
        {rows.slice(0, 6).map((r) => (
          <li key={r.key}>
            <div className="mb-1 flex justify-between gap-3 text-xs">
              <span className="truncate">{r.key}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {money(r.paise)} · {Math.round(r.share * 100)}% · {r.count}
              </span>
            </div>
            <Progress value={r.share * 100} label={r.key} />
          </li>
        ))}
      </ul>
      {rows.length > 6 && <p className="mt-2 text-xs text-muted-foreground">and {rows.length - 6} more</p>}
    </div>
  )
}

/**
 * The numbers for exactly the filtered transactions. `stats` is transactionStats() of them; `total` how many the period has
 * before filtering. `onShowList` goes to the matching transactions; `onClear` is given when no other clear button is on screen.
 */
export function FilteredSummary({ stats: s, total, periodLabel, money, onExport, onClear, onShowList }) {
  const one = (t) => (t ? `${t.note || t.category} · ${fmtDay(t.txn_date, 'd MMM yyyy')}` : undefined)
  const word = BASIS[s.basis]
  return (
    <Card data-testid="filtered-summary">
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle>Filtered results</CardTitle>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {s.count} of {plural(total, 'transaction')} in {periodLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onClear && (
            <Button variant="ghost" size="sm" onClick={onClear}>
              <X className="h-4 w-4" aria-hidden />
              Clear filters
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={!s.count} onClick={onExport}>
            <Download className="h-4 w-4" aria-hidden />
            Export filtered
          </Button>
          <Button variant="outline" size="sm" disabled={!s.count} onClick={onShowList}>
            <ArrowDown className="h-4 w-4" aria-hidden />
            Show in list
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {s.count === 0 ? (
          <p className="text-sm text-muted-foreground">No transactions match these filters.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Fact label="Expenses" value={money(s.expense)} />
              <Fact label="Income" value={money(s.income)} />
              <Fact label="Savings" value={money(s.savings)} />
              <Fact label="Net (income − expenses − savings)" value={money(s.net)} />
              <Fact label="Transactions" value={s.count} />
              <Fact label={`Average ${word}`} value={money(s.average)} sub={plural(s.basisCount, 'transaction')} />
              <Fact label={`Largest ${word}`} value={money(s.highest.amount_paise)} sub={one(s.highest)} />
              <Fact label={`Smallest ${word}`} value={money(s.lowest.amount_paise)} sub={one(s.lowest)} />
            </dl>
            <div className="grid grid-cols-1 gap-5 border-t border-border pt-4 md:grid-cols-2">
              <Breakdown title={`By category (${s.basis})`} rows={s.categories} money={money} />
              <Breakdown title={`By payment method (${s.basis})`} rows={s.methods} money={money} />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
