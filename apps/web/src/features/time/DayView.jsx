import { Cell, Pie, PieChart } from 'recharts'
import { Plus } from 'lucide-react'
import { Chart, tooltip } from '@/components/shared/charts'
import { DateNav } from '@/components/shared/DateNav'
import { EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Panel } from '@/features/insights/parts'
import { Clock } from 'lucide-react'
import { fmtDay } from '@/lib/dates'
import { DayList, Timeline } from './Timeline'
import { mins } from './format'
import { AnimatedValue } from '@/components/motion/primitives'

function Tile({ label, value, sub, tone }) {
  return (
    <Card className="p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`lt-stat-value mt-1.5 text-[1.5rem] leading-tight tabular-nums ${tone ?? ''}`}>
        {typeof value === 'string' || typeof value === 'number' ? <AnimatedValue value={value} /> : value}
      </div>
      {sub && <div className="mt-1.5 text-xs text-muted-foreground">{sub}</div>}
    </Card>
  )
}

/** One local day: the figures, the 24-hour bar, the list of blocks and gaps, and the split by category. */
export function DayView({ day, date, setDate, today, tz, byId, onAdd, onEdit, onDelete }) {
  const isToday = date === today
  const none = !day.hasData
  const v = (x) => (none ? '—' : mins(x))
  const shareOf = (m) => (day.tracked > 0 ? `${Math.round((m / day.tracked) * 100)}%` : '')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateNav date={date} onChange={setDate} today={today} />
        <Button onClick={() => onAdd(null)}>
          <Plus className="h-4 w-4" /> Add time
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="time-day-tiles">
        <Tile
          label="Tracked"
          value={v(day.tracked)}
          sub={
            day.coverage == null
              ? 'nothing has passed yet'
              : none
                ? 'nothing logged'
                : `${Math.round(day.coverage * 100)}% of the day so far`
          }
        />
        <Tile
          label="Productive"
          value={v(day.productive)}
          sub={day.productivityPct == null ? 'n/a' : `${day.productivityPct}% of logged awake time`}
        />
        <Tile label="Other tracked" value={v(day.nonProductive)} sub="not counted as productive" />
        <Tile label="Sleep" value={v(day.sleep)} sub="shown on its own" />
        <Tile label="Work" value={v(day.work)} />
        <Tile label="Study" value={v(day.study)} sub="learning and DSA" />
        <Tile label="Not logged" value={isToday || day.elapsed > 0 ? mins(day.untracked) : '—'} sub="not the same as wasted" />
        <Tile
          label="Left today"
          value={mins(day.remaining)}
          sub={isToday ? 'until midnight' : date > today ? 'a day that has not started' : 'the day is over'}
        />
      </div>

      <Panel
        title={isToday ? 'Today' : fmtDay(date, 'EEEE, d MMMM yyyy')}
        hint="Colour is logged time. Hatched gaps are time nobody logged."
      >
        {date > today ? (
          <EmptyState
            icon={Clock}
            title="This day has not started"
            description="Time is logged after it happens. Go back to today or an earlier day."
          />
        ) : (
          <>
            <Timeline day={day} tz={tz} isToday={isToday} byId={byId} onEdit={onEdit} />
            {none ? (
              <EmptyState
                className="mt-4"
                icon={Clock}
                title={isToday ? 'Nothing logged yet today' : 'Nothing was logged this day'}
                description="Start a timer, or add a block of time you already lived. Nothing is guessed: until you log it, this time is simply not logged."
                action={<Button onClick={() => onAdd(null)}>Add time</Button>}
              />
            ) : (
              <DayList day={day} tz={tz} byId={byId} onEdit={onEdit} onDelete={onDelete} onLog={onAdd} />
            )}
          </>
        )}
      </Panel>

      {day.byCategory.length > 0 && (
        <Panel title="Where the time went" hint="Share of the time you logged.">
          <div className="flex flex-wrap items-center gap-6">
            <div
              className="h-44 w-44 shrink-0"
              role="img"
              aria-label={`Time by category: ${day.byCategory.map((c) => `${c.label} ${mins(c.minutes)}`).join(', ')}.`}
            >
              <Chart height={176}>
                <PieChart>
                  <Pie
                    data={day.byCategory}
                    dataKey="minutes"
                    nameKey="label"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {day.byCategory.map((c) => (
                      <Cell key={c.key} fill={c.color} />
                    ))}
                  </Pie>
                  {tooltip({ formatter: (x, n) => [mins(x), n] })}
                </PieChart>
              </Chart>
            </div>
            <ul className="min-w-[12rem] flex-1 space-y-2.5 text-sm">
              {day.byCategory.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />
                    {c.label}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {mins(c.minutes)} · {shareOf(c.minutes)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}
    </div>
  )
}
