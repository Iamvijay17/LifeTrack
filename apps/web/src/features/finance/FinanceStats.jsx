import { PiggyBank, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
import { AnimatedValue, ease, m } from '@/components/motion/primitives'
import { budgetTone, savingsRate } from '@/domain/finance'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'

const GAUGE = {
  primary: ['#34D399', '#14B8A6'],
  success: ['#34D399', '#14B8A6'],
  warning: ['#FBBF24', '#F97316'],
  danger: ['#FB7185', '#E11D48'],
}
const ARC = 'M 12 58 A 48 48 0 0 1 108 58'

/** Half a dial showing how much of the month's budget is left. */
function BudgetGauge({ used, tone }) {
  const [from, to] = GAUGE[tone] ?? GAUGE.success
  const left = used == null ? 0 : Math.max(0, 1 - used)
  return (
    <svg viewBox="0 0 120 66" className="block h-auto w-full" aria-hidden>
      <defs>
        <linearGradient id="lt-budget-gauge" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <path d={ARC} fill="none" stroke="rgb(var(--muted))" strokeWidth="9" strokeLinecap="round" />
      {used != null && left > 0 && (
        <m.path
          d={ARC}
          fill="none"
          stroke="url(#lt-budget-gauge)"
          strokeWidth="9"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: left }}
          transition={{ duration: 0.9, ease: ease.out }}
        />
      )}
    </svg>
  )
}

export function Figure({ icon: Icon, label, value, sub, tint }) {
  return (
    <div className="min-w-0 p-4 md:p-5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <span className={cn('grid h-5 w-5 place-items-center rounded-[6px]', tint)}>
          <Icon className="h-3 w-3" aria-hidden />
        </span>
        {label}
      </div>
      <div className="lt-stat-value mt-2 truncate text-[1.5rem] leading-tight md:text-[1.75rem]">
        <AnimatedValue value={value} />
      </div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

// Whether a rise is good news (income, savings) or bad (expenses).
const RISE_IS_GOOD = { income: true, expense: false, savings: true }

/** "▲ 12% vs before", coloured by whether that direction is welcome. Nothing when there is nothing to compare with. */
function Change({ kind, change }) {
  if (!change || change.percent == null) return null
  if (change.diff === 0) return <span>No change</span>
  const up = change.diff > 0
  return (
    <span className={up === RISE_IS_GOOD[kind] ? 'text-success' : 'text-danger'}>
      {up ? '▲' : '▼'} {Math.abs(change.percent)}%<span className="sr-only">{up ? ' up' : ' down'}</span>
    </span>
  )
}

const withChange = (text, kind, change) =>
  change?.percent == null ? (
    text
  ) : (
    <>
      <Change kind={kind} change={change} />
      {text ? ` · ${text}` : ''}
    </>
  )

/**
 * Money in, money out, money kept, and what's left of the budget. `sum` is totals() of what is on screen plus the budget figures
 * of summarize(); clicking the budget edits it. `changes` compares with `previous` (a window); `budgetNote` says which spending the
 * budget counts; `noBudgetMonth` is set when the dates span more than one month, where a monthly budget means nothing.
 */
export function FinanceStats({ sum, expenseCount, isOverride, money, onEditBudget, changes, previous, budgetNote, noBudgetMonth }) {
  const used = sum.budgetUsed
  const rate = savingsRate(sum)
  const flow = sum.income + sum.expense + sum.savings
  const segments = [
    { key: 'income', value: sum.income, cls: 'bg-gradient-to-r from-emerald-400 to-emerald-500', label: 'Income' },
    { key: 'expense', value: sum.expense, cls: 'bg-gradient-to-r from-rose-400 to-rose-500', label: 'Expenses' },
    { key: 'savings', value: sum.savings, cls: 'bg-gradient-to-r from-violet-400 to-violet-500', label: 'Savings' },
  ]
  return (
    <section className="lt-hero">
      <div className="grid grid-cols-2 divide-border/70 xl:grid-cols-[1fr_1fr_1fr_1.15fr] xl:divide-x">
        <Figure
          icon={TrendingUp}
          tint="bg-success/15 text-success"
          label="Income"
          value={money(sum.income)}
          sub={withChange(undefined, 'income', changes?.income)}
        />
        <Figure
          icon={TrendingDown}
          tint="bg-rose-500/15 text-rose-500"
          label="Expenses"
          value={money(sum.expense)}
          sub={withChange(plural(expenseCount, 'transaction'), 'expense', changes?.expense)}
        />
        <Figure
          icon={PiggyBank}
          tint="bg-violet-500/15 text-violet-500"
          label="Savings"
          value={money(sum.savings)}
          sub={withChange(rate == null ? undefined : `${rate}% of income`, 'savings', changes?.savings)}
        />
        <button
          type="button"
          onClick={onEditBudget}
          disabled={noBudgetMonth}
          className="group flex min-w-0 items-center justify-between gap-2 p-4 text-left transition-colors hover:bg-mod/[0.06] md:p-5"
        >
          <span className="max-w-full shrink-0">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span className="lt-icon-soft h-5 w-5 rounded-[6px]">
                <Wallet className="h-3 w-3" aria-hidden />
              </span>
              Budget left
            </span>
            <span className="lt-stat-value mt-2 block text-[1.5rem] leading-tight [overflow-wrap:anywhere] md:text-[1.75rem]">
              <AnimatedValue value={noBudgetMonth ? '—' : sum.remaining == null ? 'No budget' : money(sum.remaining)} />
            </span>
            <span className="mt-0.5 block w-0 min-w-full text-xs text-muted-foreground">
              {noBudgetMonth
                ? 'Budgets are monthly: pick one month'
                : sum.budget
                  ? `of ${money(sum.budget)}${isOverride ? '' : ' (default)'}`
                  : 'Set a monthly budget'}
            </span>
            {budgetNote && !noBudgetMonth && <span className="block w-0 min-w-full text-xs text-muted-foreground">{budgetNote}</span>}
          </span>
          {/* The dial takes the room that the amount leaves, up to its full size: the amount breaks over two lines only when it does not fit by itself. */}
          <span
            className="min-w-0 basis-[120px] max-sm:hidden"
            role={used == null ? undefined : 'progressbar'}
            aria-label={used == null ? undefined : 'Budget used'}
            aria-valuenow={used == null ? undefined : Math.round(Math.min(100, used * 100))}
            aria-valuemin={used == null ? undefined : 0}
            aria-valuemax={used == null ? undefined : 100}
          >
            <BudgetGauge used={used} tone={budgetTone(used)} />
          </span>
        </button>
      </div>
      {flow > 0 && (
        <div aria-hidden className="flex h-1 w-full gap-px bg-muted">
          {segments.map((x) =>
            x.value > 0 ? (
              <m.span
                key={x.key}
                className={cn('h-full origin-left', x.cls)}
                style={{ flexGrow: x.value, flexBasis: 0 }}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.8, ease: ease.out }}
              />
            ) : null,
          )}
        </div>
      )}
      {sum.net != null && (
        <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-border/70 px-4 py-2 text-xs text-muted-foreground md:px-5">
          <span data-testid="cash-flow">
            Cash flow (income − expenses − savings): <strong className="tabular-nums text-foreground">{money(sum.net)}</strong>
          </span>
          {previous && (
            <span>
              Compared with {fmtDay(previous.from, 'd MMM yyyy')} – {fmtDay(previous.to, 'd MMM yyyy')}
              {previous.partial && ' (same number of days)'}
            </span>
          )}
        </p>
      )}
    </section>
  )
}
