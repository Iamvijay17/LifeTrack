import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Droplets } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, PageSkeleton } from '@/components/shared/states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Segmented, Skeleton } from '@/components/ui/misc'
import { useTable, useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useFormDay } from '@/hooks/useFormDay'
import { averageSleep, healthWeek, recentLogs, weightSeries } from '@/domain/health'
import { bodyPrefsOf } from '@lifetrack/core/healthTracking'
import { addedCardioSteps } from '@lifetrack/core/fitness'
import { drinksTotal, healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { averageEnergy, sleepConsistency, sleepGoalOf } from '@lifetrack/core/sleep'
import { lazyFile } from '@/lib/lazyFile'
import { BodyCard } from './BodyCard'
import { HealthHistory } from './HealthHistory'
import { HealthStats } from './HealthStats'
import { InsightsTab } from './InsightsTab'
import { WaterDialog } from './WaterDialog'
import { RemindersTab } from './RemindersTab'

/** Where the history scrolls to when a day is opened. */
const LOG_ID = 'health-daily-log'

// The daily log brings the validation library and the charts the chart library: the title and today's figures wait for neither.
const logForm = lazyFile(() => import('./DailyLogForm'))
const DailyLogForm = logForm.part('DailyLogForm', ({ id }) => (
  <Card id={id} aria-hidden className="lt-delayed min-h-[40rem] scroll-mt-20 space-y-4 p-5 lg:col-span-2">
    {['h-5 w-24', 'h-10', 'h-10', 'h-10', 'h-24'].map((size, i) => (
      <Skeleton key={i} className={size} />
    ))}
  </Card>
))
const charts = lazyFile(() => import('./HealthCharts'))
const HealthCharts = charts.part(
  'HealthCharts',
  <div className="lg:col-span-3">
    <PageSkeleton variant="chart" cards={0} />
  </div>,
)
const SleepTab = lazyFile(() => import('./SleepTab')).part('SleepTab', <PageSkeleton variant="chart" />)
const WaterTab = lazyFile(() => import('./WaterTab')).part('WaterTab', <PageSkeleton variant="chart" />)
const WellnessTab = lazyFile(() => import('./WellnessTab')).part('WellnessTab', <PageSkeleton variant="chart" />)

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'sleep', label: 'Sleep' },
  { value: 'water', label: 'Water' },
  { value: 'wellness', label: 'Mood' },
  { value: 'insights', label: 'Insights' },
  { value: 'reminders', label: 'Reminders' },
]

export default function HealthPage() {
  useEffect(() => {
    logForm.prefetch() // while the records are read
    charts.prefetch()
  }, [])
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, error, refetch } = useTables('health_logs', 'workouts')
  // Not part of the page's gate: the daily log must work on a database without the naps table.
  const { rows: sessions } = useTable('sleep_sessions')
  const { rows: drinks } = useTable('water_logs')
  const [day, setDay, keepDay] = useFormDay(today)
  const [waterOpen, setWaterOpen] = useState(false)
  const [params] = useSearchParams()
  // `?tab=insights` is where the weekly recap notification leads, also when this page is already open.
  const asked = params.get('tab')
  const [picked, setPicked] = useState({ tab: 'overview', asked: null })
  const tab = asked !== picked.asked && TABS.some((t) => t.value === asked) ? asked : picked.tab
  const setTab = (next) => setPicked({ tab: next, asked })
  const [moodSeen, setMoodSeen] = useState(false)
  if (tab === 'wellness' && !moodSeen) setMoodSeen(true)

  // What every tab shows: a day's water is never less than its logged drinks (the same number Food & Nutrition shows).
  const logs = useMemo(() => healthLogsWithDrinks(data.health_logs, drinks), [data.health_logs, drinks])
  const week = useMemo(() => healthWeek(logs, today), [logs, today])
  const sleep = useMemo(() => averageSleep(week), [week])
  const weight = useMemo(() => weightSeries(logs, 30), [logs])
  const todayLog = logs.find((h) => h.log_date === today)
  const cardio = addedCardioSteps(todayLog, data.workouts, today)
  const sleepGoal = sleepGoalOf(settings)
  // Consistency over the last 14 logged days, so one late night doesn't define the picture.
  const recent = useMemo(() => recentLogs(logs).slice(0, 14), [logs])
  const consistency = useMemo(() => sleepConsistency(recent, { goalMinutes: sleepGoal }), [recent, sleepGoal])
  const energy = useMemo(() => averageEnergy(recent), [recent])

  const openDay = (d) => {
    setDay(d)
    // To the form itself: on a phone it is more than a screen below the top of the page.
    document.getElementById(LOG_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <>
      <PageHeader
        inline
        title="Sleep & Health"
        description="Log once a day. Sleep is saved under the date you woke up."
        actions={
          <Button variant="outline" onClick={() => setWaterOpen(true)}>
            <Droplets className="h-4 w-4" />
            Log water
          </Button>
        }
      />
      <DataGate loading={loading} error={error} onRetry={refetch}>
        <div className="space-y-[21px]">
          <Segmented aria-label="Health sections" value={tab} onChange={setTab} options={TABS} />
          {tab === 'sleep' && <SleepTab logs={logs} today={today} goalMinutes={sleepGoal} />}
          {tab === 'water' && <WaterTab logs={logs} today={today} goalMl={settings.water_goal_ml} />}
          {tab === 'insights' && <InsightsTab logs={logs} workouts={data.workouts} today={today} settings={settings} />}
          {tab === 'reminders' && <RemindersTab />}
          {/* These two stay mounted while another tab shows, so a half-typed check-in or daily log is not lost. */}
          {moodSeen && (
            <div className={tab === 'wellness' ? undefined : 'hidden'}>
              <WellnessTab logs={logs} today={today} settings={settings} />
            </div>
          )}
          <div className={tab === 'overview' ? 'space-y-5' : 'hidden'}>
            <HealthStats
              sleep={sleep}
              weight={weight}
              todayLog={todayLog}
              cardioSteps={cardio}
              settings={settings}
              sleepGoal={sleepGoal}
              week={week}
              energy={energy}
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
              <DailyLogForm
                id={LOG_ID}
                day={day}
                today={today}
                log={data.health_logs.find((h) => h.log_date === day)}
                drinksMl={drinksTotal(drinks, day)}
                sessions={sessions}
                onDayChange={setDay}
                keepDay={keepDay}
              />
              <HealthCharts
                logs={logs}
                workouts={data.workouts}
                today={today}
                weekStartsOn={settings.week_starts_on}
                waterGoal={settings.water_goal_ml}
                stepsGoal={settings.steps_goal}
                sleepGoal={sleepGoal}
                targetKg={bodyPrefsOf(settings).targetKg}
                consistency={consistency}
                energy={energy}
              />
            </div>
            <BodyCard logs={logs} latestKg={weight.latest?.weight_kg ?? null} today={today} />
            <HealthHistory logs={logs} onSelect={openDay} goalMinutes={sleepGoal} />
          </div>
        </div>
      </DataGate>
      <WaterDialog open={waterOpen} onOpenChange={setWaterOpen} date={today} />
    </>
  )
}
