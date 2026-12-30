import { BarsChart } from '@/components/shared/simpleCharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { TodayCard } from './TodayCard'
import { WeeklyPlan } from './WeeklyPlan'

export function WeekTab({
  weekDays,
  today,
  plan,
  routines,
  workouts,
  completed,
  todays,
  planToday,
  weeks,
  planning,
  onPlan,
  onLog,
  onMarkOff,
  onUndo,
}) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <WeeklyPlan
        weekDays={weekDays}
        today={today}
        plan={plan}
        routines={routines}
        workouts={workouts}
        completed={completed}
        planning={planning}
        onPlan={onPlan}
      />
      <div className="space-y-4 lg:col-span-2">
        <TodayCard todays={todays} planToday={planToday} onLog={onLog} onMarkOff={onMarkOff} onUndo={onUndo} />
        <Card>
          <CardHeader>
            <CardTitle>Workouts per week</CardTitle>
          </CardHeader>
          <CardContent>
            <BarsChart
              rows={weeks}
              dataKey="workouts"
              name="Workouts"
              about="Workouts per week"
              lines={false}
              whole
              height={150}
              empty={weeks.every((x) => !x.workouts)}
              emptyText="Log a workout to see consistency."
            />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
