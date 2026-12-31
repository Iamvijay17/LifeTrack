import { useMemo, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { fmtDay } from '@lifetrack/utils'
import { periodFor } from '@lifetrack/core/insights'
import { BUILTIN_CATEGORIES, categoryIndex, daySummary, entryKey, rangeSummary, runningEntry } from '@lifetrack/core/timeAudit'
import { api } from '../../../src/data/client'
import { useAction } from '../../../src/hooks/useAction'
import { useNow } from '../../../src/hooks/useNow'
import { useRemove } from '../../../src/hooks/useRemove'
import { useSettings } from '../../../src/hooks/useSettings'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { BarChart } from '../../../src/ui/charts'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, DateNav, EmptyState, SelectField, StatTile, pullToRefresh } from '../../../src/ui/controls'
import { Button, Card, Field, Txt } from '../../../src/ui'
import { EntrySheet } from '../../../src/features/time/EntrySheet'
import { TimelineBar } from '../../../src/features/time/TimelineBar'
import { clockAt, columnsOf, elapsedClock, hoursOf, mins } from '../../../src/features/time/format'
import type { RowOf } from '../../../src/data/rows'
import type { TimeDay } from '../../../src/lib/coreTypes'

const NONE: never[] = []

export default function TimeAudit() {
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const tz = settings.timezone as string
  const nowMs = useNow(30_000)
  const { data, loading, refreshing, error, refetch } = useTables('time_entries', 'time_categories')
  const entries = data.time_entries ?? NONE
  const categories = data.time_categories ?? NONE
  const [chosen, setDate] = useState<string | null>(null)
  const date = chosen ?? today // after midnight it is the new day, unless another one was chosen
  const [sheet, setSheet] = useState<{ open: boolean; entry: RowOf<'time_entries'> | null; range: { start_at: string; end_at: string } | null }>({ open: false, entry: null, range: null })
  const [pick, setPick] = useState('work')
  const [note, setNote] = useState('')

  const index = useMemo(() => categoryIndex(categories), [categories])
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries])
  const running = useMemo(() => runningEntry(entries), [entries])
  const day = useMemo(() => daySummary(entries, date, tz, index, { nowMs }) as TimeDay, [entries, date, tz, index, nowMs])
  const isToday = date === today
  const none = !day.hasData
  const v = (x: number) => (none ? '—' : mins(x))

  const optionsFor = (entry: RowOf<'time_entries'> | null) => [
    ...BUILTIN_CATEGORIES.map((c) => ({ value: c.key, label: c.label })),
    ...categories.filter((c) => !c.archived || (entry && entryKey(entry) === `custom:${c.id}`)).map((c) => ({ value: `custom:${c.id}`, label: c.name })),
  ]
  const [start, starting] = useAction(() => api.startTimer({ ...columnsOf(pick), note }))
  const [stop, stopping] = useAction(async (e: RowOf<'time_entries'>) => {
    const done = await api.stopTimer(e)
    if (done) { setNote(''); return }
  })
  const [remove] = useRemove('time_entries')
  const ask = async (e: RowOf<'time_entries'>) => { if (await confirm('Delete this entry?', 'The time becomes "not logged". This cannot be undone.')) remove(e.id) }

  const week = useMemo(() => {
    const r = periodFor('week', today, settings.week_starts_on ?? 1)
    return rangeSummary(entries, r, tz, index, { nowMs, today })
  }, [entries, today, tz, index, nowMs, settings.week_starts_on])
  const weekBars = week.rows.map((r) => ({ label: fmtDay(r.date, 'EEE'), value: r.hasData ? hoursOf(r.tracked) : null }))

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Time Audit" action={<Button title="Add time" variant="ghost" onPress={() => setSheet({ open: true, entry: null, range: null })} />} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          <Card>
            {running ? (
              <RunningTimer running={running} label={index.get(entryKey(running))?.label ?? 'Other'} color={index.get(entryKey(running))?.color} onStop={() => stop(running)} pending={stopping} />
            ) : (
              <View style={{ gap: 12 }}>
                <Txt variant="heading">Start a timer</Txt>
                <SelectField label="Category" value={pick} options={optionsFor(null)} onChange={setPick} />
                <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={500} placeholder="What are you doing?" />
                <Button title="Start" onPress={() => start()} loading={starting} />
              </View>
            )}
          </Card>

          <DateNav date={date} today={today} onChange={setDate} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }} testID="time-day-tiles">
            <StatTile label="Tracked" value={v(day.tracked)} sub={none ? 'nothing logged' : `${Math.round((day.coverage ?? 0) * 100)}% of the day so far`} />
            <StatTile label="Productive" value={v(day.productive)} sub={day.productivityPct == null ? 'n/a' : `${day.productivityPct}% of logged awake time`} />
            <StatTile label="Sleep" value={v(day.sleep)} sub="shown on its own" />
            <StatTile label="Work" value={v(day.work)} />
            <StatTile label="Study" value={v(day.study)} />
            <StatTile label="Not logged" value={isToday || day.elapsed > 0 ? mins(day.untracked) : '—'} sub="not the same as wasted" />
            <StatTile label="Left today" value={mins(day.remaining)} sub={isToday ? 'until midnight' : date > today ? 'not started' : 'day is over'} />
          </View>

          <Card>
            <View style={{ gap: 10 }}>
              <Txt variant="heading">{isToday ? 'Today' : fmtDay(date, 'EEEE, d MMMM')}</Txt>
              {date > today ? <EmptyState icon="time-outline" title="This day has not started" description="Time is logged after it happens." /> : (
                <>
                  <TimelineBar day={day} tz={tz} isToday={isToday} onEdit={(id) => setSheet({ open: true, entry: byId.get(id) ?? null, range: null })} />
                  {none ? <EmptyState icon="time-outline" title={isToday ? 'Nothing logged yet today' : 'Nothing was logged this day'} description="Start a timer, or add a block you already lived. Until you log it, this time is simply not logged." action={{ label: 'Add time', onPress: () => setSheet({ open: true, entry: null, range: null }) }} /> : (
                    <View testID="time-day-list">
                      {day.segments.map((s, i) => {
                        if (s.kind === 'upcoming') return null
                        const from = clockAt(day.date, s.startMin, tz)
                        const to = s.kind === 'entry' && s.running ? 'now' : clockAt(day.date, s.endMin, tz)
                        if (s.kind === 'untracked') {
                          const range = { start_at: new Date(s.fromMs).toISOString(), end_at: new Date(s.toMs).toISOString() }
                          return (
                            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                              <View style={{ flex: 1 }}><Txt variant="small" muted>{from} – {to} · Not logged · {mins(s.minutes)}</Txt></View>
                              <Button title="Log" variant="ghost" accessibilityLabel={`Log ${from} to ${to}`} onPress={() => setSheet({ open: true, entry: null, range })} />
                            </View>
                          )
                        }
                        const entry = byId.get(s.id)
                        return (
                          <View key={`${s.id}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
                            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: s.color }} />
                            <View style={{ flex: 1 }}>
                              <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '500' }}>{s.label}{s.running ? ' · running' : ''}</Text>
                              <Txt variant="small" muted>{from} – {to} · {mins(s.minutes)}{s.continued ? ' · from the day before' : ''}{s.continues ? ' · continues tomorrow' : ''}{s.note ? ` · ${s.note}` : ''}</Txt>
                            </View>
                            {entry ? <Button title="Edit" variant="ghost" accessibilityLabel={`Edit ${s.label} ${from} to ${to}`} onPress={() => setSheet({ open: true, entry, range: null })} /> : null}
                            {entry ? <Button title="Delete" variant="ghost" accessibilityLabel={`Delete ${s.label} ${from} to ${to}`} onPress={() => ask(entry)} /> : null}
                          </View>
                        )
                      })}
                    </View>
                  )}
                </>
              )}
            </View>
          </Card>

          {day.byCategory.length > 0 ? (
            <Card>
              <Txt variant="heading">Where the time went</Txt>
              {day.byCategory.map((c) => (
                <View key={c.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.color }} />
                  <View style={{ flex: 1 }}><Txt>{c.label}</Txt></View>
                  <Txt muted>{mins(c.minutes)} · {day.tracked > 0 ? Math.round((c.minutes / day.tracked) * 100) : 0}%</Txt>
                </View>
              ))}
            </Card>
          ) : null}

          <Card>
            <View style={{ gap: 8 }}>
              <Txt variant="heading">This week</Txt>
              {week.hasData ? (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Badge tone="primary">{mins(week.totals.tracked)} tracked</Badge>
                    <Badge tone="success">{mins(week.totals.productive)} productive</Badge>
                    <Badge>{week.trackedDays} of {week.days} days logged</Badge>
                  </View>
                  <BarChart data={weekBars} unit=" h" summary={`Hours tracked this week: ${weekBars.map((b) => `${b.label} ${b.value ?? 'nothing logged'}`).join(', ')}`} />
                  <Txt variant="small" muted>Average {mins(week.avgPerTrackedDay.tracked)} per logged day. Days with nothing logged are left empty, not shown as zero.</Txt>
                </>
              ) : <Txt muted>Nothing logged this week yet. Averages only use days you logged something.</Txt>}
            </View>
          </Card>
        </DataGate>
      </ScrollView>
      <EntrySheet visible={sheet.open} entry={sheet.entry} range={sheet.range} date={date} options={optionsFor(sheet.entry)} tz={tz} onClose={() => setSheet((s) => ({ ...s, open: false }))} />
    </SafeAreaView>
  )
}

function RunningTimer({ running, label, color, onStop, pending }: { running: RowOf<'time_entries'>; label: string; color?: string; onStop: () => void; pending: boolean }) {
  const { colors } = useTheme()
  const now = useNow(1000)
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color ?? colors.primary }} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.foreground, fontWeight: '600' }}>{label} is running</Text>
          {running.note ? <Txt variant="small" muted>{running.note}</Txt> : null}
        </View>
      </View>
      <Text accessibilityRole="timer" accessibilityLabel="Time on this timer" style={{ color: colors.foreground, fontSize: 40, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'center' }}>{elapsedClock(now - Date.parse(running.start_at))}</Text>
      <Button title="Stop" variant="danger" onPress={onStop} loading={pending} />
    </View>
  )
}
