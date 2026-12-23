import { Link } from 'react-router-dom'
import { ArrowRight, UtensilsCrossed } from 'lucide-react'
import { Bar, BarChart, ReferenceLine } from 'recharts'
import { Chart, C, G, grid, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { StatCard } from '@/components/shared/StatCard'
import { EmptyState } from '@/components/shared/states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LockedCard } from '@/features/security/ModuleUnlock'
import { CALORIE_TOLERANCE, foodBucket } from '@lifetrack/core/nutritionReport'
import { fmtGrams, fmtKcal, fmtMl } from '@/domain/nutrition'
import { buckets } from './pdf/templates'

const orDash = (v, fmt) => (v == null ? '—' : fmt(v))
const daysText = (x) => (x.of ? `${x.hit} of ${x.of} days` : 'counts once the day is over')

/** Food and water over the report's range. `food` is buildReport().food: null when nothing was ever logged by the end of the range. */
export function ReportFood({ food, locked, today, weekStartsOn }) {
  if (locked) return <LockedCard module="nutrition" />
  if (!food)
    return (
      <Card data-module="nutrition">
        <CardHeader>
          <CardTitle>Food &amp; nutrition</CardTitle>
        </CardHeader>
        <CardContent>
          <EmptyState
            icon={UtensilsCrossed}
            title="No food logged by the end of this period"
            description="Log your meals and the calories, protein and days on target will appear here."
            action={
              <Link to="/nutrition" className="inline-flex items-center gap-1 text-sm font-medium text-mod-text hover:underline">
                Log a meal <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            }
          />
        </CardContent>
      </Card>
    )
  const { goal, calorieDays, proteinDays, waterDays } = food
  const bks = buckets(food.daily[0].date, food.daily.at(-1).date, weekStartsOn)
  const rows = bks.map((b) => ({
    label: b.label,
    ...foodBucket(
      food.daily.filter((d) => d.date >= b.from && d.date <= b.to),
      today,
    ),
  }))
  const per = bks.unit === 'day' ? 'per day' : `per day, by ${bks.unit}`
  return (
    <section data-module="nutrition" aria-label="Food & nutrition" className="space-y-4">
      <h2 className="text-base font-semibold">Food &amp; nutrition</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          icon={UtensilsCrossed}
          label="Average calories"
          value={orDash(food.kcalAvg, fmtKcal)}
          sub={`${food.loggedDays} of ${food.days} days logged`}
        />
        <StatCard
          label="Average protein"
          value={orDash(food.proteinAvg, fmtGrams)}
          sub={proteinDays ? `target met: ${daysText(proteinDays)}` : 'no protein target set'}
        />
        <StatCard
          label="On calorie target"
          value={orDash(calorieDays?.rate, (v) => `${Math.round(v * 100)}%`)}
          sub={calorieDays ? daysText(calorieDays) : 'no calorie target set'}
        />
        <StatCard
          label="Average water"
          value={orDash(food.waterAvgMl, fmtMl)}
          sub={waterDays ? `goal met: ${daysText(waterDays)}` : 'no water goal set'}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FoodChart title={`Calories ${per}`} rows={rows} k="kcal" name="Calories" fmt={fmtKcal} goal={goal.kcal} empty="No food logged" />
        <FoodChart title={`Water ${per}`} rows={rows} k="waterMl" name="Water" fmt={fmtMl} goal={goal.waterMl} empty="No water logged" />
      </div>
      <p className="text-xs text-muted-foreground">
        Averages use only the days you logged; other days are left out, not counted as zero. Today joins them once it is over.
        {goal.kcal ? ` On target means within ${CALORIE_TOLERANCE * 100}% of ${fmtKcal(goal.kcal)}.` : ''}
        {goal.kcal || goal.protein || goal.waterMl ? ' Targets are the ones set now.' : ''}
      </p>
    </section>
  )
}

function FoodChart({ title, rows, k, name, fmt, goal, empty }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h3">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Chart
          summary={seriesSummary(name, rows, k)}
          height={200}
          empty={!rows.some((r) => r[k] != null)}
          emptyText={`${empty} in this range.`}
        >
          <BarChart data={rows}>
            {grid()}
            {xAxis({ dataKey: 'label', minTickGap: 16 })}
            {yAxis({ width: 44 })}
            {tooltip({ formatter: (v) => [fmt(v), name] })}
            {goal && <ReferenceLine y={goal} stroke={C.success} strokeDasharray="4 4" ifOverflow="extendDomain" />}
            <Bar dataKey={k} name={name} fill={G.mod} radius={[6, 6, 2, 2]} maxBarSize={36} />
          </BarChart>
        </Chart>
      </CardContent>
    </Card>
  )
}
