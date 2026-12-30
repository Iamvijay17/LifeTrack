import { Bar, BarChart } from 'recharts'
import { BookOpen } from 'lucide-react'
import { Chart, C, grid, tooltip, xAxis, yAxis, seriesSummary } from '@/components/shared/charts'
import { StatCard } from '@/components/shared/StatCard'
import { Progress } from '@/components/ui/misc'
import { fmtDuration } from '@/lib/dates'
import { Block, EmptyNote, Panel } from './Layout'
import { plural } from '@/lib/format'

export function LearningSection({ learning: l }) {
  return (
    <Block icon={BookOpen} module="learning" title="Career & learning">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Study hours" value={fmtDuration(l.minutes)} sub={plural(l.sessionCount, 'session')} />
        <StatCard label="DSA problems solved" value={l.problems} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title={`Study hours per ${l.unit}`}>
          <Chart
            summary={seriesSummary('Hours studied', l.chart, 'value', ' h')}
            height={190}
            empty={l.minutes === 0}
            emptyText="No completed study sessions in this range."
          >
            <BarChart data={l.chart}>
              {grid()}
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis()}
              {tooltip({ formatter: (v) => [`${v} h`, 'Studied'] })}
              <Bar dataKey="value" fill={C.mod} radius={[5, 5, 2, 2]} />
            </BarChart>
          </Chart>
        </Panel>
        <Panel title="Learning goals">
          {l.goals.length === 0 ? (
            <EmptyNote>No learning goals yet.</EmptyNote>
          ) : (
            <ul className="space-y-3">
              {l.goals.map(({ goal, progress }) => (
                <li key={goal.id}>
                  <div className="mb-1 flex justify-between text-sm">
                    <span className="truncate">{goal.title}</span>
                    <span className="text-muted-foreground">{progress.percent}%</span>
                  </div>
                  <Progress value={progress.percent} tone={progress.percent >= 100 ? 'success' : 'primary'} label={goal.title} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </Block>
  )
}
