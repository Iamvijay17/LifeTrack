import { useMemo } from 'react'
import { Area, AreaChart, Bar, BarChart, Cell, ComposedChart, Legend, Line, Pie, PieChart } from 'recharts'
import { Chart, C, PALETTE, grid, tooltip, xAxis, yAxis, G } from '@/components/shared/charts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { bucketSeries, bucketUnit } from '@/domain/finance'
import { fmtDay } from '@/lib/dates'

const PER = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' }
const NOUN = { expense: 'spending', income: 'income', savings: 'savings' }

/**
 * Charts of the filtered transactions. `stats` is transactionStats() of the ones inside the chosen dates (`rows`); `trendRows`
 * are the filtered transactions of the longer `trend` window.
 */
export function FinanceCharts({ stats, rows, period, trendRows, trend, today, money, weekStartsOn }) {
  const { basis, categories, methods } = stats
  const noun = NOUN[basis]
  const trendUnit = bucketUnit(trend) === 'year' ? 'year' : 'month'
  const series = useMemo(() => bucketSeries(trendRows, trend, { unit: trendUnit }), [trendRows, trend, trendUnit])
  const trendTitle = trendUnit === 'year' ? 'Income and expenses by year' : series.length === 6 ? 'Last 6 months' : 'Month by month'

  // A period that is still running stops at today, unless something is already dated later.
  const upto = useMemo(() => {
    if (!(period.from <= today && today < period.to)) return period.to
    return rows.reduce((latest, t) => (t.txn_date > latest ? t.txn_date : latest), today)
  }, [period.from, period.to, rows, today])
  const unit = bucketUnit({ from: period.from, to: upto })
  const spread = useMemo(
    () =>
      bucketSeries(rows, { from: period.from, to: upto }, { unit, weekStartsOn }).map((b) => ({
        // Days of one month read best as plain numbers.
        label: unit === 'day' && period.from.slice(0, 7) === upto.slice(0, 7) ? fmtDay(b.key, 'd') : b.label,
        paise: b[basis],
        amount: b[basis] / 100,
      })),
    [rows, period.from, upto, unit, weekStartsOn, basis],
  )
  const spreadTitle = `${PER[unit]} ${noun}`
  const color = basis === 'expense' ? C.danger : C.mod

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>{noun[0].toUpperCase() + noun.slice(1)} by category</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="relative">
              {categories.length > 0 && (
                <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Most on</p>
                    <p className="max-w-[6.5rem] truncate text-sm font-semibold tracking-tight">{categories[0].key}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">{Math.round(categories[0].share * 100)}%</p>
                  </div>
                </div>
              )}
              <Chart
                height={200}
                empty={categories.length === 0}
                emptyText="Nothing to show for these dates and filters."
                summary={categories.map((b) => `${b.key} ${money(b.paise)}, ${Math.round(b.share * 100)}%`).join('; ')}
              >
                <PieChart>
                  <Pie
                    data={categories.map((b) => ({ name: b.key, value: b.paise / 100 }))}
                    dataKey="value"
                    innerRadius={64}
                    outerRadius={90}
                    paddingAngle={3}
                    cornerRadius={5}
                    stroke="none"
                  >
                    {categories.map((b, i) => (
                      <Cell key={b.key} fill={PALETTE[i % PALETTE.length]} aria-label={b.key} />
                    ))}
                  </Pie>
                  {tooltip({ formatter: (v) => money(Math.round(v * 100)) })}
                </PieChart>
              </Chart>
            </div>
            <ul className="mt-3 space-y-2">
              {categories.slice(0, 6).map((b, i) => (
                <li key={b.key} className="flex items-center justify-between gap-3 text-xs">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
                    <span className="truncate">{b.key}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {money(b.paise)} · {Math.round(b.share * 100)}%
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {methods.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>By payment method</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {methods.map((m) => (
                  <li key={m.key} className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate">{m.key}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {money(m.paise)} · {Math.round(m.share * 100)}%
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
      <div className="space-y-4 lg:col-span-3">
        <Card>
          <CardHeader>
            <CardTitle>{trendTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <Chart
              height={220}
              empty={series.every((s) => !s.income && !s.expense && !s.savings)}
              emptyText="Add transactions to see trends."
              summary={series
                .map(
                  (s) =>
                    `${s.label}: income ${money(s.income)}, expenses ${money(s.expense)}, savings ${money(s.savings)}, cash flow ${money(s.net)}`,
                )
                .join('; ')}
            >
              <ComposedChart data={series}>
                {grid()}
                {xAxis({ dataKey: 'label', minTickGap: 8 })}
                {yAxis({ tickFormatter: (v) => money(v, { compact: true }), width: 56 })}
                {tooltip({ formatter: (v) => money(v) })}
                <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                <Bar name="Income" dataKey="income" fill={G.success} radius={[5, 5, 2, 2]} />
                <Bar name="Expenses" dataKey="expense" fill={G.danger} radius={[5, 5, 2, 2]} />
                <Bar name="Savings" dataKey="savings" fill={G.violet} radius={[5, 5, 2, 2]} />
                <Line name="Cash flow" dataKey="net" stroke={C.mod} strokeWidth={2} dot={false} />
              </ComposedChart>
            </Chart>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{spreadTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <Chart
              height={140}
              empty={spread.every((d) => !d.paise)}
              emptyText="Nothing to show for these dates and filters."
              summary={`${spreadTitle}. Highest ${money(Math.max(...spread.map((d) => d.paise), 0))} of ${money(stats.basisTotal)} in total.`}
            >
              {/* One or two points make no line: bars show them. */}
              {spread.length < 3 ? (
                <BarChart data={spread}>
                  {xAxis({ dataKey: 'label' })}
                  {tooltip({ formatter: (v) => money(Math.round(v * 100)) })}
                  <Bar name={noun} dataKey="amount" fill={color} radius={[5, 5, 2, 2]} maxBarSize={48} />
                </BarChart>
              ) : (
                <AreaChart data={spread}>
                  {xAxis({ dataKey: 'label', minTickGap: 18 })}
                  {tooltip({ formatter: (v) => [money(Math.round(v * 100)), noun] })}
                  <Area
                    type="monotone"
                    dataKey="amount"
                    stroke={color}
                    strokeWidth={2.5}
                    fill={basis === 'expense' ? G.dangerArea : color}
                    fillOpacity={basis === 'expense' ? 1 : 0.15}
                    dot={false}
                    activeDot={{ r: 4 }}
                  />
                </AreaChart>
              )}
            </Chart>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
