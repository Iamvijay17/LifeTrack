import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { notesDashboard } from '@lifetrack/core/moduleDashboards'
import { useTables } from '../../hooks/useTables'
import { BarChart, LineChart } from '../../ui/charts'
import { DataGate, StatTile } from '../../ui/controls'
import { Card, Txt } from '../../ui'
import { BarList, RangePicker, inWords } from './parts'
import type { RowOf } from '../../data/rows'
import type { Settings } from '../../hooks/useSettings'

const notesText = (n: number) => `${n} note${n === 1 ? '' : 's'}`

/** Writing habits: notes and journal over time, mood, and what the notes are about. `onCategory` and `onTag` open the matching notes. */
export function NotesDashboard({ notes, today, settings, onCategory, onTag }: { notes: RowOf<'notes'>[]; today: string; settings: Settings; onCategory: (c: string) => void; onTag: (t: string) => void }) {
  const { data, loading, error, refetch } = useTables('journal_entries')
  const journal = data.journal_entries
  const [days, setDays] = useState(30)
  const d = useMemo(() => notesDashboard(notes, journal, { today, tz: settings.timezone, weekStartsOn: settings.week_starts_on, days }), [notes, journal, today, settings.timezone, settings.week_starts_on, days])
  const per = days > 31 ? 'per week' : 'per day'
  const mood = d.trend.flatMap((b) => (b.mood == null ? [] : [{ label: b.label, value: b.mood }]))
  return (
    <DataGate loading={loading} error={error} onRetry={refetch}>
      <RangePicker days={days} onDays={setDays} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <StatTile label="Notes" value={d.total} sub={`${d.created} new · ${d.pinned} pinned`} />
        <StatTile label="Journal days" value={d.journalDays} sub={`of ${days}`} progress={(d.journalDays / days) * 100} />
        <StatTile label="Journal streak" value={d.streak} sub={d.streak === 1 ? 'day' : 'days in a row'} />
        <StatTile label="Average mood" value={d.avgMood ?? '—'} sub={d.avgMood == null ? 'no ratings yet' : 'out of 5'} />
      </View>
      <Card>
        <Txt variant="heading">{`Notes written ${per}`}</Txt>
        <BarChart height={130} data={d.trend.map((b) => ({ label: b.label, value: b.notes }))} summary={inWords('Notes written', d.trend, 'notes')} />
      </Card>
      <Card>
        <Txt variant="heading">Mood (1–5)</Txt>
        {mood.length < 2 ? <Txt muted>Pick a mood in the daily journal on two days to see the trend.</Txt> : <LineChart data={mood} summary={inWords('Mood', mood, 'value')} />}
      </Card>
      <Card>
        <Txt variant="heading">Notes by category</Txt>
        {d.byCategory.length === 0 ? <Txt muted>No notes yet.</Txt> : <BarList rows={d.byCategory.map((c) => ({ name: c.name, text: notesText(c.count), parts: [{ value: c.count }], onPress: () => onCategory(c.name) }))} />}
      </Card>
      <Card>
        <Txt variant="heading">Top tags</Txt>
        {d.topTags.length === 0 ? <Txt muted>Tag your notes to see what you write about most.</Txt> : <BarList rows={d.topTags.map((t) => ({ name: `#${t.name}`, text: notesText(t.count), parts: [{ value: t.count }], onPress: () => onTag(t.name) }))} />}
      </Card>
    </DataGate>
  )
}
