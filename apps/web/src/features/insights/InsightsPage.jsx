import { Suspense, lazy, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { BarChart3, ChevronLeft, ChevronRight, FileDown, FileSpreadsheet, Loader2, Printer, Sheet } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FirstUseHint } from '@/components/shared/FirstUseHint'
import { DataGate, EmptyState } from '@/components/shared/states'
import { SkeletonLoader } from '@/components/loaders/SkeletonLoader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { useTable, useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useHealthLogs } from '@/features/health/useHealthLogs'
import { buildInsightsReport } from '@/domain/insights'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { fmtDay } from '@/lib/dates'
import { quietly } from '@/lib/chunkReload'
import { formatMoney } from '@/lib/money'
import { download } from '@/services/csv'
import { downloadBytes } from '@/services/xlsx'
import { logAudit } from '@/services/auditLog'
import { usePdfExport } from '@/features/reports/pdf/usePdfExport'
import { insightsFilename, insightsToCsv, insightsToPdf } from './exports'
import { KIND_NAME, periodLabel } from './format'
import { SavedReports } from './SavedReports'
import { insightsFilenameXlsx, insightsToXlsx } from './xlsxExport'
import { usePeriod } from './usePeriod'

// The chart library is a third of what this page weighs: the title and the controls do not wait for it.
const loadOverview = () => import('./Overview')
const loadModules = () => import('./Modules')
const Overview = lazy(() => loadOverview().then((m) => ({ default: m.Overview })))
const moduleTab = (name) => lazy(() => loadModules().then((m) => ({ default: m[name] })))
const LearningTab = moduleTab('LearningTab')
const FitnessTab = moduleTab('FitnessTab')
const FoodTab = moduleTab('FoodTab')
const FinanceTab = moduleTab('FinanceTab')
const HabitsTab = moduleTab('HabitsTab')

const TABLES = [
  'habits',
  'habit_logs',
  'study_sessions',
  'focus_sessions',
  'learning_topics',
  'goals',
  'milestones',
  'job_applications',
  'application_history',
  'interview_events',
  'workouts',
  'exercise_logs',
  'health_logs',
  'transactions',
  'tasks',
  'food_logs',
  'nutrition_settings',
]
const NONE = []
const KINDS = ['day', 'week', 'month', 'quarter', 'year', 'custom'].map((value) => ({
  value,
  label: value === 'custom' ? 'Custom' : value[0].toUpperCase() + value.slice(1),
}))
const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'learning', label: 'Career & Learning' },
  { value: 'fitness', label: 'Fitness' },
  { value: 'nutrition', label: 'Food' },
  { value: 'finance', label: 'Finance' },
  { value: 'habits', label: 'Habits & Routine' },
]

export default function InsightsPage() {
  const today = useToday()
  const { settings } = useSettings()
  const { closed } = useModuleLocks()
  const closedKey = closed.join()
  const { data: loaded, loading, error, refetch } = useTables(...TABLES)
  const healthLogs = useHealthLogs(loaded.health_logs)
  // Optional table (migration 0018): a missing one must not take the page down; habits are then counted as never paused.
  const { rows: habitPauses } = useTable('habit_pauses')
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'overview'
  // Fetched while the records are still loading, so the charts are usually here first.
  useEffect(() => {
    quietly(tab === 'overview' ? loadOverview : loadModules).catch(() => {}) // the tab itself reports a failed download
  }, [tab])
  const period = usePeriod(today, settings.week_starts_on, 'month')
  const money = (paise, opts) => formatMoney(paise, settings.currency, opts)

  // A locked module's tables are treated as empty (the database hands a locked session nothing), so no figure from it reaches the page or an export.
  const data = useMemo(
    () => ({
      ...Object.fromEntries(Object.entries(loaded).map(([t, rows]) => [t, tableClosed(closed, t) ? NONE : rows])),
      health_logs: healthLogs,
      habit_pauses: habitPauses,
    }),
    [loaded, healthLogs, habitPauses, closedKey], // eslint-disable-line react-hooks/exhaustive-deps -- `closed` changes exactly when its key does
  )
  const locked = {
    finance: tableClosed(closed, 'transactions'),
    fitness: tableClosed(closed, 'workouts'),
    health: tableClosed(closed, 'health_logs'),
    jobs: tableClosed(closed, 'job_applications'),
    nutrition: tableClosed(closed, 'food_logs'),
  }

  const report = useMemo(
    () =>
      buildInsightsReport(data, {
        kind: period.kind,
        range: period.range,
        today,
        weekStartsOn: settings.week_starts_on,
        plan: settings.workout_plan,
        tz: settings.timezone,
        waterGoalMl: settings.water_goal_ml,
      }),
    [data, period.kind, period.range, today, settings.week_starts_on, settings.workout_plan, settings.timezone, settings.water_goal_ml],
  )

  const exportCsv = () => {
    download(insightsFilename(report, 'csv'), insightsToCsv(report, { currency: settings.currency }))
    void logAudit('export', 'data', 'Insights report exported (CSV)', { kind: report.kind })
    toast.success('CSV report downloaded')
  }
  const exportXlsx = () => {
    try {
      downloadBytes(insightsFilenameXlsx(report), insightsToXlsx(report, { currency: settings.currency, generated: today }))
      void logAudit('export', 'data', 'Insights report exported (Excel)', { kind: report.kind })
      toast.success('Excel report downloaded')
    } catch (e) {
      toast.error(`Could not build the Excel file: ${e.message}`)
    }
  }
  const pdf = usePdfExport()
  const exportPdf = () =>
    pdf.start(async (onProgress) => ({
      bytes: await insightsToPdf(
        report,
        { money, currency: settings.currency, timezone: settings.timezone },
        { onProgress: (f) => onProgress(f, 'Building the report') },
      ),
      filename: insightsFilename(report, 'pdf'),
    }))

  const { current, partial, future } = report.ranges
  const n = report.notes
  const notes = [
    n.duplicates && `${n.duplicates} duplicate record${n.duplicates === 1 ? '' : 's'} merged`,
    n.orphans && `${n.orphans} record${n.orphans === 1 ? '' : 's'} of deleted items ignored`,
    n.future && `${n.future} future-dated record${n.future === 1 ? '' : 's'} ignored`,
    n.unfinished && `${n.unfinished} unfinished or discarded study session${n.unfinished === 1 ? '' : 's'} not counted`,
  ].filter(Boolean)

  return (
    <>
      <PageHeader
        title="Insights"
        description="Trends, consistency and period-over-period comparisons from your own records."
        actions={
          <>
            <Button variant="outline" onClick={exportPdf} disabled={!report.hasAnyData || future || pdf.busy}>
              {pdf.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
              {pdf.busy ? `Building PDF ${Math.round(pdf.progress * 100)}%` : 'PDF'}
            </Button>
            <Button variant="outline" onClick={exportCsv} disabled={!report.hasAnyData || future}>
              <FileSpreadsheet className="h-4 w-4" />
              CSV
            </Button>
            <Button variant="outline" onClick={exportXlsx} disabled={!report.hasAnyData || future}>
              <Sheet className="h-4 w-4" />
              Excel
            </Button>
            <Button variant="outline" onClick={() => window.print()} disabled={!report.hasAnyData || future}>
              <Printer className="h-4 w-4" />
              Print
            </Button>
          </>
        }
      />
      <FirstUseHint id="insights" title="Compare periods">
        Pick a day, week, month, quarter, year or your own range to compare it with the one before. Save the setup, print it, or export it
        as PDF, Excel or CSV.
      </FirstUseHint>

      <div className="mb-2 flex flex-wrap items-center gap-3 print:hidden">
        <Segmented aria-label="Report period" value={period.kind} onChange={period.setKind} options={KINDS} />
        {period.kind === 'custom' ? (
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="w-36"
              value={period.custom.from}
              max={period.custom.to}
              onChange={(e) => e.target.value && period.setCustom({ ...period.custom, from: e.target.value })}
            />
            <span className="text-muted-foreground">→</span>
            <Input
              type="date"
              aria-label="To"
              className="w-36"
              value={period.custom.to}
              min={period.custom.from}
              max={today}
              onChange={(e) => e.target.value && period.setCustom({ ...period.custom, to: e.target.value })}
            />
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label={`Previous ${period.kind}`} onClick={period.prev}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-[8.5rem] text-center text-sm font-medium tabular-nums" aria-live="polite">
              {periodLabel(period.kind, period.range, fmtDay)}
            </span>
            <Button variant="outline" size="icon" aria-label={`Next ${period.kind}`} onClick={period.next} disabled={!period.canNext}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            {period.offset !== 0 && (
              <Button variant="ghost" size="sm" onClick={period.reset}>
                Current
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="mb-3">
        <SavedReports
          kind={period.kind}
          custom={period.custom}
          tab={tab}
          onApply={(c) => {
            if (!c) return
            period.setKind(c.kind)
            if (c.kind === 'custom') period.setCustom({ from: c.from, to: c.to })
            setParams(c.tab === 'overview' ? {} : { tab: c.tab }, { replace: true })
          }}
        />
      </div>
      <p className="mb-4 text-xs text-muted-foreground" data-testid="insights-range-note">
        {KIND_NAME[period.kind]} report · {fmtDay(period.range.from, 'd MMM yyyy')} – {fmtDay(period.range.to, 'd MMM yyyy')}
        {future
          ? ' · this period has not started yet'
          : partial
            ? ` · counted through ${fmtDay(current.upto, 'd MMM')} (${current.days} ${current.days === 1 ? 'day' : 'days'}); future days are not counted`
            : ''}
      </p>

      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
        {!report.hasAnyData ? (
          <EmptyState
            icon={BarChart3}
            title="No history to analyse yet"
            description="Insights are built only from what you record: study sessions, workouts, meals, transactions, habits and tasks. Log a few days and the trends, comparisons and reports will appear here. Nothing is estimated in the meantime."
          />
        ) : (
          <div className="space-y-4">
            <Segmented
              aria-label="Insight area"
              value={tab}
              onChange={(v) => setParams(v === 'overview' ? {} : { tab: v }, { replace: true })}
              options={TABS}
            />
            {future ? (
              <EmptyState
                icon={BarChart3}
                title="This period has not started yet"
                description="Nothing is counted for days that have not happened. Go back to the current period, or pick an earlier one."
              />
            ) : (
              <Suspense fallback={<SkeletonLoader variant="chart" />}>
                {tab === 'overview' ? (
                  <Overview report={report} money={money} />
                ) : tab === 'learning' ? (
                  <LearningTab report={report} money={money} locked={locked} />
                ) : tab === 'fitness' ? (
                  <FitnessTab report={report} money={money} locked={locked} />
                ) : tab === 'nutrition' ? (
                  <FoodTab report={report} money={money} locked={locked} />
                ) : tab === 'finance' ? (
                  <FinanceTab report={report} money={money} locked={locked} />
                ) : (
                  <HabitsTab report={report} money={money} />
                )}
              </Suspense>
            )}
            {notes.length > 0 && <p className="text-xs text-muted-foreground">Data notes: {notes.join(' · ')}.</p>}
          </div>
        )}
      </DataGate>
    </>
  )
}
