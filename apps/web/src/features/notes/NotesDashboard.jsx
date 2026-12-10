import { useMemo, useState } from 'react'
import { Bar, BarChart, Legend, Line, LineChart } from 'recharts'
import { CalendarDays, Flame, NotebookPen, Smile } from 'lucide-react'
import { notesDashboard } from '@lifetrack/core/moduleDashboards'
import { BarList, EmptyLine, Panel, RangeRow } from '@/components/shared/ModuleDashboard'
import { C, Chart, grid, seriesSummary, tooltip, xAxis, yAxis } from '@/components/shared/charts'
import { DataGate } from '@/components/shared/states'
import { StatCard } from '@/components/shared/StatCard'
import { useTable } from '@/hooks/store'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/utils'

/** Writing habits: notes and journal over time, mood, and what the notes are about. `onCategory` and `onTag` open the matching notes. */
export default function NotesDashboard(props) {
  const { rows, loading, error, refetch } = useTable('journal_entries')
  return (
    <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
      <Content {...props} journal={rows} />
    </DataGate>
  )
}

function Content({ notes, journal, today, settings, onCategory, onTag }) {
  const [days, setDays] = useState(30)
  const { timezone: tz, week_starts_on: weekStartsOn } = settings
  const d = useMemo(
    () => notesDashboard(notes, journal, { today, tz, weekStartsOn, days }),
    [notes, journal, today, tz, weekStartsOn, days],
  )
  return (
    <div className="space-y-4">
      <RangeRow days={days} onDays={setDays}>
        {fmtDay(d.from, 'd MMM')} – {fmtDay(today, 'd MMM')}
      </RangeRow>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={NotebookPen} label="Notes" value={d.total} sub={`${d.created} new · ${d.pinned} pinned`} />
        <StatCard
          icon={CalendarDays}
          label="Journal days"
          value={d.journalDays}
          sub={`of ${days}`}
          progress={(d.journalDays / days) * 100}
        />
        <StatCard icon={Flame} label="Journal streak" value={d.streak} sub={d.streak === 1 ? 'day' : 'days in a row'} />
        <StatCard icon={Smile} label="Average mood" value={d.avgMood ?? '—'} sub={d.avgMood == null ? 'no ratings yet' : 'out of 5'} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Notes and journal" hint={days > 31 ? 'per week' : 'per day'} className="lg:col-span-2">
          <Chart
            height={220}
            empty={d.created + d.journalDays === 0}
            emptyText="Write a note or a journal entry to start the chart."
            summary={`${seriesSummary('Notes written', d.trend, 'notes')} ${seriesSummary('Journal entries', d.trend, 'journal')}`}
          >
            <BarChart data={d.trend}>
              {grid()}
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis({ allowDecimals: false })}
              {tooltip()}
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="notes" name="Notes" stackId="a" fill={C.mod} maxBarSize={36} />
              <Bar dataKey="journal" name="Journal entries" stackId="a" fill={C.primary} radius={[6, 6, 0, 0]} maxBarSize={36} />
            </BarChart>
          </Chart>
        </Panel>
        <Panel title="Notes by category">
          {d.byCategory.length === 0 ? (
            <EmptyLine>No notes yet.</EmptyLine>
          ) : (
            <BarList
              label="Notes by category"
              rows={d.byCategory.map((c) => ({
                name: c.name,
                text: plural(c.count, 'note'),
                parts: [{ value: c.count, className: 'bg-mod' }],
                onClick: () => onCategory(c.name),
              }))}
            />
          )}
        </Panel>
        <Panel title="Mood (1–5)" hint="from your journal" className="lg:col-span-2">
          <Chart
            height={200}
            empty={d.avgMood == null}
            emptyText="Pick a mood in the daily journal to see it here."
            summary={seriesSummary('Mood', d.trend, 'mood')}
          >
            <LineChart data={d.trend}>
              {grid()}
              {xAxis({ dataKey: 'label', minTickGap: 16 })}
              {yAxis({ domain: [1, 5], ticks: [1, 2, 3, 4, 5] })}
              {tooltip({ formatter: (v) => [`${v} / 5`, 'Mood'] })}
              <Line type="monotone" dataKey="mood" stroke={C.mod} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
            </LineChart>
          </Chart>
        </Panel>
        <Panel title="Top tags">
          {d.topTags.length === 0 ? (
            <EmptyLine>Tag your notes to see what you write about most.</EmptyLine>
          ) : (
            <BarList
              label="Top tags"
              rows={d.topTags.map((t) => ({
                name: `#${t.name}`,
                text: plural(t.count, 'note'),
                parts: [{ value: t.count, className: 'bg-mod' }],
                onClick: () => onTag(t.name),
              }))}
            />
          )}
        </Panel>
      </div>
    </div>
  )
}
