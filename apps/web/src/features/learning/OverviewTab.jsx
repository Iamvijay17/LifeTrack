import { BarsChart } from '@/components/shared/simpleCharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StudyTimer } from './StudyTimer'

/** Timer + this week's study hours. */
export function OverviewTab({ running, goals, topics, today, week, weekMinutes }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <div className="lg:col-span-2">
        <StudyTimer running={running} goals={goals} topics={topics} today={today} />
      </div>
      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle>This week (hours)</CardTitle>
        </CardHeader>
        <CardContent>
          <BarsChart
            rows={week}
            dataKey="hours"
            unit=" h"
            name="Studied"
            about="Hours studied this week"
            empty={weekMinutes === 0}
            emptyText="Complete a study session to see your week."
          />
        </CardContent>
      </Card>
    </div>
  )
}
