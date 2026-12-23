import { useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { FileDown, FileSpreadsheet, GitCompareArrows, Loader2 } from 'lucide-react'
import { PRESETS, buildThenNow } from '@lifetrack/core/thenNow'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, EmptyState } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { useTable, useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useHealthLogs } from '@/features/health/useHealthLogs'
import { usePdfExport } from '@/features/reports/pdf/usePdfExport'
import { addDays } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { download } from '@/services/csv'
import { logAudit } from '@/services/auditLog'
import { thenNowFilename, thenNowToCsv, thenNowToPdf } from './exports'
import { describePeriods } from './format'
import { ExplorePanel, GroupSection, PeriodBanner, SummaryStrip } from './parts'

// The tables Insights reads, plus budgets (budget use). Time Audit's tables and habit pauses come from migrations that may not have run on
// this database yet: they are read on their own, so a missing one means "no data" for that group instead of an error for the page.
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
  'budgets',
]
const NONE = []
const OPTIONS = PRESETS.map((p) => ({ value: p.key, label: p.short }))
const BREAKDOWN_OF = { finance: 'spending', learning: 'study', fitness: 'workouts', habits: 'habits', time: 'time' }

/** Which lockable module a metric's figures come from (weight and steps live in the health log, whatever section shows them). */
const lockModuleOf = (m) =>
  m.group === 'finance'
    ? 'finance'
    : m.group === 'health' || ['weightAvg', 'weightChange', 'steps'].includes(m.key)
      ? 'health'
      : m.group === 'fitness'
        ? 'fitness'
        : null

export default function ThenNowPage() {
  const today = useToday()
  const { settings } = useSettings()
  const { closed } = useModuleLocks()
  const closedKey = closed.join()
  const { data: loaded, loading, error, refetch } = useTables(...TABLES)
  const healthLogs = useHealthLogs(loaded.health_logs)
  const { rows: habitPauses } = useTable('habit_pauses')
  const { rows: timeEntries } = useTable('time_entries')
  const { rows: timeCategories } = useTable('time_categories')
  const [params, setParams] = useSearchParams()
  const preset = PRESETS.some((p) => p.key === params.get('preset')) ? params.get('preset') : 'month'
  const [custom, setCustom] = useState({ from: addDays(today, -29), to: today })
  const [selected, setSelected] = useState(null)
  const exploreRef = useRef(null)
  const money = (paise, opts) => formatMoney(paise, settings.currency, opts)

  // A locked module's tables are treated as empty (the database hands a locked session nothing), so no figure from it reaches the page or an export.
  const raw = useMemo(
    () => ({
      ...Object.fromEntries(Object.entries(loaded).map(([t, rows]) => [t, tableClosed(closed, t) ? NONE : rows])),
      health_logs: healthLogs,
      habit_pauses: habitPauses,
      time_entries: timeEntries,
      time_categories: timeCategories,
    }),
    [loaded, healthLogs, habitPauses, timeEntries, timeCategories, closedKey], // eslint-disable-line react-hooks/exhaustive-deps -- `closed` changes exactly when its key does
  )
  const lockedBy = (m) => {
    const key = lockModuleOf(m)
    return key && closed.includes(key) ? key : null
  }
  const result = useMemo(
    () =>
      buildThenNow(raw, {
        preset,
        custom,
        today,
        tz: settings.timezone,
        nowMs: Date.now(),
        weekStartsOn: settings.week_starts_on,
        plan: settings.workout_plan,
      }),
    [raw, preset, custom, today, settings.timezone, settings.week_starts_on, settings.workout_plan],
  )
  const periods = describePeriods(result)

  const comparable = result.metrics.filter((m) => m.verdict !== 'unavailable' && !lockedBy(m))
  const chosen = comparable.find((m) => m.key === selected) ?? comparable.find((m) => m.key === 'studyMinutes') ?? comparable[0] ?? null
  const chart = (key) => {
    setSelected(key)
    exploreRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const exportOpts = { currency: settings.currency, hidden: (m) => !!lockedBy(m) }
  const exportCsv = () => {
    download(thenNowFilename(result, 'csv'), thenNowToCsv(result, exportOpts))
    void logAudit('export', 'data', 'Then vs Now exported (CSV)', { preset })
    toast.success('CSV downloaded')
  }
  const pdf = usePdfExport()
  const exportPdf = () =>
    pdf.start(async (onProgress) => ({
      bytes: await thenNowToPdf(
        result,
        { ...exportOpts, money, timezone: settings.timezone },
        { onProgress: (f) => onProgress(f, 'Building the report') },
      ),
      filename: thenNowFilename(result, 'pdf'),
    }))

  const n = result.notes
  const notes = [
    n.duplicates && `${n.duplicates} duplicate record${n.duplicates === 1 ? '' : 's'} merged`,
    n.orphans && `${n.orphans} record${n.orphans === 1 ? '' : 's'} of deleted items ignored`,
    n.future && `${n.future} future-dated record${n.future === 1 ? '' : 's'} ignored`,
    n.unfinished && `${n.unfinished} unfinished or discarded study session${n.unfinished === 1 ? '' : 's'} not counted`,
  ].filter(Boolean)
  const canExport = result.hasAnyData && !result.future

  return (
    <>
      <PageHeader
        title="Then vs Now"
        description="How you are doing compared with an earlier period, across every part of your life, from your own records."
        actions={
          <>
            <Button variant="outline" onClick={exportPdf} disabled={!canExport || pdf.busy}>
              {pdf.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
              {pdf.busy ? `Building PDF ${Math.round(pdf.progress * 100)}%` : 'PDF'}
            </Button>
            <Button variant="outline" onClick={exportCsv} disabled={!canExport}>
              <FileSpreadsheet className="h-4 w-4" />
              CSV
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <Segmented
          aria-label="Compare"
          value={preset}
          onChange={(v) => {
            setParams(v === 'month' ? {} : { preset: v }, { replace: true })
            setSelected(null)
          }}
          options={OPTIONS}
        />
        <span className="text-sm font-medium" data-testid="preset-label" aria-live="polite">
          {result.label}
        </span>
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="From"
              className="w-36"
              value={custom.from}
              max={custom.to}
              onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })}
            />
            <span className="text-muted-foreground" aria-hidden>
              →
            </span>
            <Input
              type="date"
              aria-label="To"
              className="w-36"
              value={custom.to}
              min={custom.from}
              max={today}
              onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })}
            />
          </div>
        )}
      </div>

      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
        {!result.hasAnyData ? (
          <EmptyState
            icon={GitCompareArrows}
            title="Nothing to compare yet"
            description="Then vs Now is built only from what you record: study sessions, workouts, spending, sleep, habits and time. Log a few days and your first comparison appears here. Nothing is estimated in the meantime."
          />
        ) : (
          <div className="space-y-6">
            <PeriodBanner periods={periods} />
            {result.future ? (
              <EmptyState
                icon={GitCompareArrows}
                title="This period has not started yet"
                description="Nothing is counted for days that have not happened. Pick another range."
              />
            ) : (
              <>
                <SummaryStrip summary={result.summary} periods={periods} />
                <div ref={exploreRef} className="scroll-mt-20">
                  <ExplorePanel
                    result={result}
                    money={money}
                    groupedMetrics={result.groups.map((g) => ({ ...g, metrics: g.metrics.filter((m) => !lockedBy(m)) }))}
                    selected={chosen?.key ?? null}
                    onSelect={setSelected}
                  />
                </div>
                {result.groups.map((g) => {
                  const lock = g.metrics.map(lockedBy).find(Boolean) ?? null
                  return (
                    <GroupSection
                      key={g.key}
                      group={g}
                      money={money}
                      names={result.names}
                      lockedModule={lock}
                      metricLocked={lockedBy}
                      breakdown={lock && g.metrics.every((m) => lockedBy(m)) ? null : result.breakdowns[BREAKDOWN_OF[g.key]]}
                      onChart={chart}
                      selectedKey={chosen?.key}
                      to={g.web}
                    />
                  )
                })}
              </>
            )}
            <p className="text-xs text-muted-foreground">
              Figures come from the same records as Insights. A dash is "no data", never zero, and a change from zero is shown as new
              instead of a percentage.{notes.length > 0 && ` Data notes: ${notes.join(' · ')}.`}
            </p>
          </div>
        )}
      </DataGate>
    </>
  )
}
