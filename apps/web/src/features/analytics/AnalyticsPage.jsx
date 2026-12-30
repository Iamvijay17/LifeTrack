import { useEffect, useMemo } from 'react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, PageSkeleton } from '@/components/shared/states'
import { DateRangePicker } from '@/components/shared/DateRangePicker'
import { useTable, useTables } from '@/hooks/store'
import { useDateRange } from '@/hooks/useDateRange'
import { useHealthLogs } from '@/features/health/useHealthLogs'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { buildAnalytics } from '@/domain/analytics'
import { fmtDay } from '@/lib/dates'
import { lazyFile } from '@/lib/lazyFile'
import { formatMoney } from '@/lib/money'

// They bring the chart library, which the title and the choice of dates do not wait for.
const sections = lazyFile(() => import('./AnalyticsSections'))
const AnalyticsSections = sections.part('AnalyticsSections', <PageSkeleton variant="chart" />)

const TABLES = [
  'study_sessions',
  'goals',
  'milestones',
  'job_applications',
  'application_history',
  'interview_events',
  'workouts',
  'health_logs',
  'transactions',
  'habits',
  'habit_logs',
]

export default function AnalyticsPage() {
  useEffect(() => sections.prefetch(), []) // while the records are read
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, error, refetch } = useTables(...TABLES)
  const healthLogs = useHealthLogs(data.health_logs)
  // Pauses are optional (migration 0018): if the table is missing, habits are counted as if never paused instead of failing the page.
  const { rows: habitPauses } = useTable('habit_pauses')
  const range = useDateRange(today, settings.week_starts_on, 'month')
  const { from, to } = range
  const money = (paise, opts) => formatMoney(paise, settings.currency, opts)

  const a = useMemo(
    () =>
      buildAnalytics(
        { ...data, health_logs: healthLogs, habit_pauses: habitPauses },
        { from, to, today, weekStartsOn: settings.week_starts_on, plan: settings.workout_plan, tz: settings.timezone },
      ),
    [data, healthLogs, habitPauses, from, to, today, settings.week_starts_on, settings.workout_plan, settings.timezone],
  )

  return (
    <>
      <PageHeader title="Analytics" description="Trends across everything you track." />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <DateRangePicker range={range} className="contents" />
        <span className="text-xs text-muted-foreground">
          {fmtDay(from, 'd MMM yyyy')} – {fmtDay(to, 'd MMM yyyy')}
        </span>
      </div>
      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
        <AnalyticsSections a={a} money={money} />
      </DataGate>
    </>
  )
}
