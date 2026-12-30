import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { FileSpreadsheet, Tags } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FirstUseHint } from '@/components/shared/FirstUseHint'
import { DataGate, PageSkeleton } from '@/components/shared/states'
import { drawings } from '@/components/shared/simpleCharts'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/misc'
import { useTables } from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { usePdfExport } from '@/features/reports/pdf/usePdfExport'
import { BUILTIN_CATEGORIES, categoryIndex, daySummary, entryKey, runningEntry } from '@lifetrack/core/timeAudit'
import { download } from '@/services/csv'
import { startTimer, stopTimer } from '@/services/timeAuditApi'
import { logAudit } from '@/services/auditLog'
import { lazyFile } from '@/lib/lazyFile'
import { CategoriesDialog } from './CategoriesDialog'
import { CompareView } from './CompareView'
import { DayView } from './DayView'
import { TimerCard } from './TimerCard'
import { columnsOf } from './format'
import { logCsv, logFilename, summaryCsv, summaryFilename, timeToPdf } from './exports'
import { useNow } from './useNow'

// The form brings the validation library and the longer periods the chart library: the day waits for neither.
const EntryDialog = lazyFile(() => import('./EntryDialog')).dialog('EntryDialog')
const RangeView = lazyFile(() => import('./RangeView')).part('RangeView', <PageSkeleton variant="chart" />)

const TABS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'compare', label: 'Compare' },
]
const NONE = []

export default function TimeAuditPage() {
  useEffect(() => drawings.prefetch(), []) // while the records are read
  const today = useToday()
  const { settings } = useSettings()
  const tz = settings.timezone
  const nowMs = useNow()
  const { data, loading, error, refetch } = useTables('time_entries', 'time_categories')
  const entries = data.time_entries ?? NONE
  const categories = data.time_categories ?? NONE
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'day'
  const [date, setDate] = useState(today)
  const [dlg, setDlg] = useState({ open: false, entry: null, range: null })
  const [cats, setCats] = useState(false)

  const index = useMemo(() => categoryIndex(categories), [categories])
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries])
  const running = useMemo(() => runningEntry(entries), [entries])
  const day = useMemo(() => daySummary(entries, date, tz, index, { nowMs }), [entries, date, tz, index, nowMs])
  const usage = useMemo(() => {
    const m = new Map()
    for (const e of entries) if (e.custom_category_id) m.set(e.custom_category_id, (m.get(e.custom_category_id) ?? 0) + 1)
    return m
  }, [entries])

  // What a person can pick: the built-in kinds and their own active ones (plus the archived one an entry already has).
  const optionsFor = (entry) => [
    ...BUILTIN_CATEGORIES.map((c) => ({ value: c.key, label: c.label })),
    ...categories
      .filter((c) => !c.archived || (entry && entryKey(entry) === `custom:${c.id}`))
      .map((c) => ({ value: `custom:${c.id}`, label: c.name })),
  ]

  const [start, starting] = useAction(({ value, note }) => startTimer({ ...columnsOf(value), note }), { success: 'Timer started' })
  const [stop, stopping] = useAction(async (entry) => {
    const done = await stopTimer(entry)
    if (!done) toast('Stopped. It ran for no time, so nothing was saved.')
    else if (Date.parse(done.end_at) < Date.now() - 5_000) toast('Stopped and saved. It was cut at the 24-hour limit for one entry.')
    else toast.success('Timer stopped and saved')
  })
  const remove = useConfirmedDelete('time_entries', 'Entry deleted')
  const onDelete = (e) =>
    remove(e.id, { title: 'Delete this entry?', description: 'The time becomes "not logged". This cannot be undone.' })
  const open = (entry, range = null) => setDlg({ open: true, entry, range })

  const pdf = usePdfExport()
  const exportPdf = (sum, label) =>
    pdf.start(async (onProgress) => ({
      bytes: await timeToPdf(sum, { label, timezone: tz }, { onProgress: (f) => onProgress(f, 'Building the report') }),
      filename: summaryFilename(sum.range, 'pdf'),
    }))
  const exportLog = () => {
    download(logFilename(today), logCsv(entries, tz, categories, Date.now()))
    void logAudit('export', 'data', 'Time log exported (CSV)', { rows: entries.length })
    toast.success('Time log downloaded')
  }
  const exportSummary = (sum) => {
    download(summaryFilename(sum.range), summaryCsv(sum))
    void logAudit('export', 'data', 'Time summary exported (CSV)', { days: sum.days })
    toast.success('CSV downloaded')
  }

  return (
    <>
      <PageHeader
        inline
        title="Time Audit"
        description="Where your 24 hours go. Logged time, and the time that was not logged, kept apart."
        actions={
          <>
            <Button variant="outline" onClick={() => setCats(true)}>
              <Tags className="h-4 w-4" /> Categories
            </Button>
            <Button variant="outline" onClick={exportLog} disabled={!entries.length}>
              <FileSpreadsheet className="h-4 w-4" /> Export log
            </Button>
          </>
        }
      />
      <FirstUseHint id="time-audit" title="Log your day">
        Start a timer as you begin something, or add a block afterwards. Time you do not log stays "not logged": it is never counted as
        wasted.
      </FirstUseHint>
      <DataGate loading={loading} error={error} onRetry={refetch} skeleton="chart">
        <div className="space-y-4">
          <TimerCard
            running={running}
            index={index}
            options={optionsFor(running)}
            pending={starting || stopping}
            onStart={start}
            onStop={stop}
          />
          <Segmented
            aria-label="Time audit view"
            value={tab}
            onChange={(v) => setParams(v === 'day' ? {} : { tab: v }, { replace: true })}
            options={TABS}
          />
          {tab === 'day' ? (
            <DayView
              day={day}
              date={date}
              setDate={setDate}
              today={today}
              tz={tz}
              byId={byId}
              onAdd={(range) => open(null, range)}
              onEdit={open}
              onDelete={onDelete}
            />
          ) : tab === 'compare' ? (
            <CompareView entries={entries} categories={index} today={today} tz={tz} weekStartsOn={settings.week_starts_on} nowMs={nowMs} />
          ) : (
            <RangeView
              key={tab}
              kind={tab}
              entries={entries}
              categories={index}
              today={today}
              tz={tz}
              weekStartsOn={settings.week_starts_on}
              nowMs={nowMs}
              onCsv={exportSummary}
              onPdf={exportPdf}
              pdfBusy={pdf.busy}
            />
          )}
        </div>
      </DataGate>
      <EntryDialog
        open={dlg.open}
        onOpenChange={(o) => setDlg((d) => ({ ...d, open: o }))}
        entry={dlg.entry}
        range={dlg.range}
        date={date}
        options={optionsFor(dlg.entry)}
        tz={tz}
        nowMs={nowMs}
      />
      <CategoriesDialog open={cats} onOpenChange={setCats} categories={categories} usage={usage} />
    </>
  )
}
