import { useCallback, useEffect, useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { buildCalendarItems } from '@lifetrack/core/calendar'
import { calendarPrefs, eventsNear, stepDate, viewRange } from '@lifetrack/core/calendarView'
import { addDays, isValidDay, localDayMinutes, monthStart } from '@lifetrack/utils'
import { api } from '../../../src/data/client'
import { DayList } from '../../../src/features/calendar/DayList'
import { ItemDetails } from '../../../src/features/calendar/ItemDetails'
import { ItemForm, type FormState } from '../../../src/features/calendar/ItemForm'
import { MonthGrid } from '../../../src/features/calendar/MonthGrid'
import { useCompleteTask } from '../../../src/features/planner/taskActions'
import { useAction } from '../../../src/hooks/useAction'
import { useNow } from '../../../src/hooks/useNow'
import { useSettings } from '../../../src/hooks/useSettings'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { afterSheetClose } from '../../../src/ui/Sheet'
import { DataGate, MonthNav, pullToRefresh } from '../../../src/ui/controls'
import { Button, Card, Txt } from '../../../src/ui'
import type { CalendarItem, CalendarPrefs } from '../../../src/lib/coreTypes'
import type { RowOf } from '../../../src/data/rows'

// The calendar itself needs these. The rest is context (interviews, reminders, deadlines): if one of them cannot be read, the calendar still works and says so.
const CORE = ['tasks', 'calendar_events', 'calendar_event_exceptions'] as const
const CONTEXT = ['interview_events', 'job_applications', 'reminders', 'goals', 'milestones', 'recurring_rules', 'learning_topics'] as const

export default function Calendar() {
  const { colors } = useTheme()
  const router = useRouter()
  const params = useLocalSearchParams<{ date?: string; on?: string }>()
  const today = useToday()
  const nowMs = useNow(60_000)
  const { settings } = useSettings()
  const prefs = useMemo(() => calendarPrefs(settings) as CalendarPrefs, [settings])
  const tz: string = prefs.timezone
  const core = useTables(...CORE)
  const context = useTables(...CONTEXT)
  // One date drives the screen: its month is shown above, its items below. null follows today past midnight.
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { if (isValidDay(params.date)) setPicked(params.date) }, [params.date])
  const date = picked ?? today
  const month = date.slice(0, 7)
  const range = useMemo(() => viewRange('month', monthStart(date), prefs.week_starts_on), [month, prefs.week_starts_on]) // eslint-disable-line react-hooks/exhaustive-deps -- `month` is the month of `date`: another day in it is the same range

  const items = useMemo((): CalendarItem[] => {
    const { from, to } = range
    const c = core.data, x = context.data
    return buildCalendarItems({
      tasks: c.tasks, events: eventsNear(c.calendar_events, c.calendar_event_exceptions, from, to), exceptions: c.calendar_event_exceptions,
      interviews: x.interview_events, applications: x.job_applications, reminders: x.reminders, goals: x.goals, milestones: x.milestones, recurringRules: x.recurring_rules, topics: x.learning_topics,
    }, { from, to, tz, today, nowMs })
  }, [core.data, context.data, range, tz, today, nowMs])

  const [details, setDetails] = useState<CalendarItem | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  // The day in a link from the search is the event's UTC day; its own is the one it is shown on here. A repeating event opens on its first time that was not
  // cancelled, or on the one the link names (`on`, from Home).
  useOpenRecord(core, {
    event: { rows: core.data.calendar_events, open: (e) => {
      const day = localDayMinutes(Date.parse(e.starts_at), e.timezone || tz).date
      const between = (from: string, to: string): CalendarItem[] => buildCalendarItems({ events: [e], exceptions: core.data.calendar_event_exceptions }, { from, to, tz, today, nowMs })
      const near = isValidDay(params.on) ? params.on : null
      const named = near && isValidDay(params.date) ? between(addDays(params.date, -1), addDays(params.date, 1)).find((i) => i.occurrenceDate === near) : null
      const item = named ?? between(day, addDays(day, 400))[0]
      setPicked(named ? params.date! : item?.date ?? day)
      setDetails(item ?? null)
    } },
  })
  const [complete] = useCompleteTask(today)
  const [reopen] = useAction((t: RowOf<'tasks'>) => api.setTaskStatus(t, 'pending', today))
  const toggle = (i: CalendarItem) => (i.kind !== 'task' ? undefined : i.done ? reopen(i.row) : complete(i.row))
  const select = useCallback((d: string) => setPicked(d), [])
  const create = () => setForm({ date })
  const refetch = () => Promise.all([core.refetch(), context.refetch()])

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(core.refreshing || context.refreshing, refetch)} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Calendar" action={<Button title="＋ New" accessibilityLabel="New event or task" onPress={create} />} />
        <DataGate loading={core.loading} error={core.error} onRetry={refetch}>
          {context.error ? (
            <Card>
              <Txt variant="small" muted>Some interviews, reminders or deadlines could not be loaded.</Txt>
              <Button title="Try again" variant="ghost" onPress={refetch} />
            </Card>
          ) : null}
          <Card style={{ paddingHorizontal: 8 }}>
            <MonthNav month={monthStart(date)} thisMonth={monthStart(today)} onChange={(m) => setPicked(m === null ? null : stepDate('month', date, m > date ? 1 : -1))} />
            <View style={{ height: 6 }} />
            <MonthGrid days={range.days} month={month} items={items} today={today} selected={date} onSelect={select} />
          </Card>
          <DayList date={date} items={items} today={today} prefs={prefs} onOpen={setDetails} onToggle={toggle} onCreate={create} />
        </DataGate>
      </ScrollView>
      <ItemDetails item={details} prefs={prefs} today={today} onClose={() => setDetails(null)}
        onEdit={(item) => { setDetails(null); afterSheetClose(() => setForm({ item })) }}
        onNavigate={(route) => { setDetails(null); afterSheetClose(() => router.push(route as never)) }} />
      <ItemForm state={form} prefs={prefs} today={today} onClose={(savedOn) => { setForm(null); if (savedOn && !form?.item) setPicked(savedOn) }} />
    </SafeAreaView>
  )
}
