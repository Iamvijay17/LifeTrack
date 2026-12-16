import { useMemo } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { todayList } from '@lifetrack/core/agenda'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { afterFire } from '@lifetrack/core/reminders'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { useHabits } from '@/features/habits/useHabits'
import { TodayCard } from '@/features/overview/TodayCard'
import { useQuick } from '@/features/quick/QuickActions'
import { LockedModulesNotice } from '@/features/security/ModuleUnlock'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useTable, useTables } from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { fmtDay, timeStrInTz } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { saveRow, setHabitStatus, setTaskStatus } from '@/services/api'

/** Everything that needs doing today, overdue first, ticked off in place. The rules are todayList() in core. */
export default function TodayPage() {
  const today = useToday()
  const { settings } = useSettings()
  const { timezone: tz, week_starts_on: weekStartsOn, currency } = settings
  const quick = useQuick()
  const { closed } = useModuleLocks()
  const { data, loading, error, refetch } = useTables(
    'tasks',
    'workouts',
    'routines',
    'job_applications',
    'interview_events',
    'reminders',
    'learning_topics',
  )
  // Read on their own, as on the dashboard: a database without these tables yet must not take the page down.
  const { rows: events } = useTable('calendar_events')
  const { rows: exceptions } = useTable('calendar_event_exceptions')
  const { rows: recurringRules } = useTable('recurring_rules')
  const { habits, logs: habitLogs, loading: habitsLoading, error: habitsError } = useHabits(today, weekStartsOn)

  // A locked module's rows never reach the list.
  const open = (table, rows) => (tableClosed(closed, table) ? [] : rows)
  const agenda = todayList(
    {
      tasks: open('tasks', data.tasks),
      habits: open('habits', habits),
      habitLogs: open('habit_logs', habitLogs),
      workouts: open('workouts', data.workouts),
      routines: open('routines', data.routines),
      applications: open('job_applications', data.job_applications),
      interviews: open('interview_events', data.interview_events),
      reminders: open('reminders', data.reminders),
      topics: open('learning_topics', data.learning_topics),
      events: open('calendar_events', events),
      exceptions: open('calendar_event_exceptions', exceptions),
      recurringRules: open('recurring_rules', recurringRules),
    },
    { today, tz, weekStartsOn, workoutPlan: tableClosed(closed, 'workouts') ? {} : settings.workout_plan },
  )
  const nowTime = useMemo(() => timeStrInTz(new Date(), tz).slice(0, 5), [tz, data, habitLogs]) // eslint-disable-line react-hooks/exhaustive-deps -- moves on when the rows do

  const [reopen] = useAction((task) => setTaskStatus(task, 'pending', today))
  // Puts a ticked reminder back as it was.
  const [restore] = useAction((r) =>
    saveRow('reminders', r, { remind_date: r.remind_date, active: true, last_fired_on: r.last_fired_on ?? null }),
  )
  const [toggle] = useAction(async (item) => {
    if (item.kind === 'habit') return setHabitStatus(item.refId, today, item.done ? null : 'done')
    const row = item.source
    if (item.kind === 'reminder') {
      // Done for this time round: a one-off switches off, a repeating one moves to its next day.
      await saveRow('reminders', row, afterFire(row, today))
      toast.success('Reminder done', { action: { label: 'Undo', onClick: () => restore(row) } })
      return
    }
    if (item.done) return reopen(row)
    await setTaskStatus(row, 'done', today)
    // A repeating task has already made its next occurrence, so it is undone from the Planner instead.
    toast.success('Task completed', row.recurrence === 'none' ? { action: { label: 'Undo', onClick: () => reopen(row) } } : undefined)
  })

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Today"
        description={fmtDay(today)}
        actions={
          <Button onClick={() => quick.open('task')}>
            <Plus className="h-4 w-4" aria-hidden /> Add task
          </Button>
        }
      />
      <DataGate loading={loading || habitsLoading} error={error || habitsError} onRetry={refetch}>
        <LockedModulesNotice className="mb-4" />
        <TodayCard
          title="To do"
          agenda={agenda}
          today={today}
          nowTime={nowTime}
          money={(paise) => formatMoney(paise, currency)}
          onToggle={toggle}
          tickReminders
        />
      </DataGate>
    </div>
  )
}
