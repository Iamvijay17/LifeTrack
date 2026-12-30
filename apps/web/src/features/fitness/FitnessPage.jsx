import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useContextMenu, usePageContextMenu } from '@/components/context-menu'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, PageSkeleton } from '@/components/shared/states'
import { drawings } from '@/components/shared/simpleCharts'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/misc'
import { useTables } from '@/hooks/store'
import * as store from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useAction } from '@/hooks/useAction'
import { historyOf, libraryGroups, planLabel, setsByWorkout, weekStats, weeklySeries } from '@/domain/fitness'
import { weightSeries } from '@/domain/health'
import { addDays, eachDay, startOfWeek } from '@/lib/dates'
import { lazyFile } from '@/lib/lazyFile'
import { exerciseItems, fitnessPageItems, routineItems, workoutItems } from './contextMenu'
import { FitnessStats } from './FitnessStats'
import { HistoryTab } from './HistoryTab'
import { LibraryTab } from './LibraryTab'
import { RoutinesTab } from './RoutinesTab'
import { WeekTab } from './WeekTab'

// The forms bring the validation library and two of the tabs the chart library: the page waits for neither.
const WorkoutDialog = lazyFile(() => import('./WorkoutDialog')).dialog('WorkoutDialog')
const RoutineDialog = lazyFile(() => import('./RoutineDialog')).dialog('RoutineDialog')
const ExerciseDialog = lazyFile(() => import('./ExerciseDialog')).dialog('ExerciseDialog')
const MeasurementDialog = lazyFile(() => import('./MeasurementDialog')).dialog('MeasurementDialog')
const ProgressTab = lazyFile(() => import('./ProgressTab')).part('ProgressTab', <PageSkeleton variant="chart" />)
const BodyTab = lazyFile(() => import('./BodyTab')).part('BodyTab', <PageSkeleton variant="chart" cards={0} />)

const TABS = [
  { value: 'week', label: 'This week' },
  { value: 'progress', label: 'Progress' },
  { value: 'routines', label: 'Routines' },
  { value: 'history', label: 'History' },
  { value: 'library', label: 'Exercises' },
  { value: 'body', label: 'Body' },
]

export default function FitnessPage() {
  useEffect(() => drawings.prefetch(), []) // while the records are read
  const today = useToday()
  const { settings, save: saveSettings } = useSettings()
  const weekStartsOn = settings.week_starts_on
  const { data, loading, error, refetch } = useTables(
    'workouts',
    'exercise_logs',
    'routines',
    'exercises',
    'body_measurements',
    'health_logs',
  )
  // The tab lives in the URL (?tab=), so Back from an exercise's page lands where you were.
  const [params, setParams] = useSearchParams()
  const tab = TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'week'
  const setTab = (t) => setParams(t === 'week' ? {} : { tab: t }, { replace: true })
  const [workoutDlg, setWorkoutDlg] = useState({ open: false, workout: null, date: today, routineId: null })
  const [routineDlg, setRoutineDlg] = useState({ open: false, routine: null })
  const [exerciseDlg, setExerciseDlg] = useState(false)
  const [measurementDlg, setMeasurementDlg] = useState(false)

  const [markOff] = useAction(
    (status) => store.insert('workouts', { workout_date: today, status, name: status === 'rest' ? 'Rest day' : 'Skipped', kind: 'other' }),
    { success: 'Saved' },
  )
  const [undoOff] = useAction((records) =>
    store.removeMany(
      'workouts',
      records.map((x) => x.id),
    ),
  )
  const [setPlan, planning] = useAction(
    (dow, value) => saveSettings({ workout_plan: { ...settings.workout_plan, [dow]: value || null } }),
    { success: 'Plan updated' },
  )

  const routines = useMemo(() => data.routines.filter((r) => !r.archived_at), [data.routines])
  const plan = useMemo(() => settings.workout_plan ?? {}, [settings.workout_plan])
  const weekStart = startOfWeek(today, weekStartsOn)
  const weekDays = useMemo(() => eachDay(weekStart, addDays(weekStart, 6)), [weekStart])
  const logsByWorkout = useMemo(() => setsByWorkout(data.exercise_logs), [data.exercise_logs])
  const completed = useMemo(() => data.workouts.filter((x) => x.status === 'completed'), [data.workouts])
  const stats = useMemo(() => weekStats({ completed, weekStart, plan, logsByWorkout }), [completed, weekStart, plan, logsByWorkout])
  const weeks = useMemo(() => weeklySeries(completed, logsByWorkout, weekStart), [completed, logsByWorkout, weekStart])
  const weight = useMemo(() => weightSeries(data.health_logs), [data.health_logs])
  const history = useMemo(() => historyOf(data.workouts), [data.workouts])
  const library = useMemo(() => [...data.exercises].sort((a, b) => a.name.localeCompare(b.name)), [data.exercises])
  const groups = useMemo(() => libraryGroups(data.exercises), [data.exercises])
  const todays = data.workouts.filter((x) => x.workout_date === today)

  const logWorkout = (extra = {}) => setWorkoutDlg({ open: true, workout: null, date: today, routineId: null, ...extra })
  const menu = useContextMenu()
  const navigate = useNavigate()
  usePageContextMenu(() =>
    fitnessPageItems({
      tab,
      logWorkout,
      newRoutine: () => setRoutineDlg({ open: true, routine: null }),
      newExercise: () => setExerciseDlg(true),
    }),
  )
  const editWorkout = (workout) => logWorkout({ workout, date: workout.workout_date })
  const workoutProps = (x, sets) =>
    menu.bind(() => workoutItems(x, { today, sets, onEdit: editWorkout }), { label: `Actions for ${x.name}` })
  const routineProps = (r) =>
    menu.bind(
      () =>
        routineItems(r, {
          onStart: (routine) => logWorkout({ routineId: routine.id }),
          onEdit: (routine) => setRoutineDlg({ open: true, routine }),
        }),
      {
        label: `Actions for ${r.name}`,
      },
    )
  const exerciseProps = (e, demo) => menu.bind(() => exerciseItems(e, { demo, navigate }), { label: `Actions for ${e.name}` })

  return (
    <>
      <PageHeader
        inline
        title="Gym & Fitness"
        description="Plan your week, log your sets and see your progress."
        actions={
          <Button onClick={() => logWorkout()}>
            <Plus className="h-4 w-4" />
            Log workout
          </Button>
        }
      />
      <DataGate loading={loading} error={error} onRetry={refetch}>
        <div className="space-y-5">
          <FitnessStats stats={stats} latestWeight={weight.latest} week={{ days: weekDays, today, workouts: data.workouts, plan }} />
          <Segmented value={tab} onChange={setTab} options={TABS} />

          {tab === 'week' && (
            <WeekTab
              weekDays={weekDays}
              today={today}
              plan={plan}
              routines={routines}
              workouts={data.workouts}
              completed={completed}
              todays={todays}
              planToday={planLabel(plan, routines, today)}
              weeks={weeks}
              planning={planning}
              onPlan={setPlan}
              onLog={() => logWorkout()}
              onMarkOff={markOff}
              onUndo={undoOff}
            />
          )}
          {tab === 'progress' && <ProgressTab logs={data.exercise_logs} workouts={data.workouts} onLog={() => logWorkout()} />}
          {tab === 'routines' && (
            <RoutinesTab
              routines={routines}
              onCreate={() => setRoutineDlg({ open: true, routine: null })}
              onEdit={(routine) => setRoutineDlg({ open: true, routine })}
              onStart={(routine) => logWorkout({ routineId: routine.id })}
              cardProps={routineProps}
            />
          )}
          {tab === 'history' && (
            <HistoryTab
              history={history}
              logsByWorkout={logsByWorkout}
              today={today}
              weekStartsOn={weekStartsOn}
              onEdit={editWorkout}
              rowProps={workoutProps}
            />
          )}
          {tab === 'library' && <LibraryTab groups={groups} onCreate={() => setExerciseDlg(true)} chipProps={exerciseProps} />}
          {tab === 'body' && (
            <BodyTab weightData={weight.data} measurements={data.body_measurements} onLog={() => setMeasurementDlg(true)} />
          )}
        </div>
      </DataGate>

      <WorkoutDialog
        open={workoutDlg.open}
        workout={workoutDlg.workout}
        sets={workoutDlg.workout ? (logsByWorkout.get(workoutDlg.workout.id) ?? []) : []}
        routines={routines}
        library={library}
        today={today}
        date={workoutDlg.date}
        routineId={workoutDlg.routineId}
        onOpenChange={(o) => setWorkoutDlg((d) => ({ ...d, open: o }))}
      />
      <RoutineDialog
        open={routineDlg.open}
        routine={routineDlg.routine}
        library={library}
        onOpenChange={(o) => setRoutineDlg((d) => ({ ...d, open: o }))}
      />
      <ExerciseDialog open={exerciseDlg} onOpenChange={setExerciseDlg} />
      <MeasurementDialog open={measurementDlg} onOpenChange={setMeasurementDlg} today={today} />
    </>
  )
}
