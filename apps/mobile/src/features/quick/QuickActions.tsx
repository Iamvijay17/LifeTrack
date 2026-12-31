import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import { QUICK_KINDS } from '@lifetrack/core/dashboard'
import { parseStudyTarget } from '@lifetrack/core/learning'
import { api } from '../../data/client'
import { FreshOnly } from '../../data/freshOnly'
import { useTable } from '../../data/useTable'
import { useTables } from '../../hooks/useTables'
import { useHealthLogs } from '../health/useHealthLogs'
import { useAction } from '../../hooks/useAction'
import { useSettings } from '../../hooks/useSettings'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useToday } from '../../hooks/useToday'
import { useWanted } from '../../hooks/useWanted'
import { habitsToday } from '@lifetrack/core/habits'
import { useTheme } from '../../providers/ThemeProvider'
import { ApplicationForm } from '../jobs/forms'
import { WorkoutForm } from '../fitness/forms'
import { TransactionForm } from '../finance/forms'
import { WaterSheet } from '../health/WaterSheet'
import { studyTargetOptions } from '../learning/StudyTimer'
import { TaskForm } from '../planner/TaskForm'
import { Sheet, afterSheetClose } from '../../ui/Sheet'
import { SelectField } from '../../ui/controls'
import { Button, Txt } from '../../ui'
import type { HabitToday } from '../../lib/coreTypes'
import { useHabitRows } from '../habits/useHabitRows'

export type QuickKind = (typeof QUICK_KINDS)[number]['kind']
const Ctx = createContext<{ open: (k: QuickKind) => void }>({ open: () => {} })
export const useQuick = () => useContext(Ctx)

function StudyStart({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const today = useToday()
  const { data, loading } = useTables('goals', 'learning_topics', 'study_sessions')
  const [target, setTarget] = useState('')
  const running = data.study_sessions.some((s) => s.status === 'running')
  const openTimer = () => { onClose(); afterSheetClose(() => router.push('/module/learning')) }
  const [start, pending] = useSheetSave(true, openTimer, async () => { await api.startStudy(parseStudyTarget(target, data.goals), today); return true })
  return (
    <Sheet visible title="Start study session" onClose={onClose} footer={running ? <Button title="Open timer" onPress={openTimer} /> : <Button title="Start timer" onPress={start} loading={pending || loading} />}>
      {running ? <Txt muted>A timer is already running. Stop it on the Learning screen before starting another.</Txt>
        : (<><Txt muted>The timer keeps running on all your devices.</Txt><SelectField label="What are you studying?" value={target} options={studyTargetOptions(data.goals, data.learning_topics)} onChange={setTarget} /></>)}
    </Sheet>
  )
}

function HabitCheck({ s, onToggle }: { s: HabitToday; onToggle: (id: string, done: boolean) => unknown }) {
  const { id, name } = s.habit
  const [done, want, saving] = useWanted(s.today?.status === 'done')
  return <Button title={`${done ? '✓' : '○'} ${name}`} accessibilityLabel={`${name}, ${done ? 'done' : 'not done'}`} variant={done ? 'primary' : 'ghost'} onPress={() => { if (!saving) want(!done, onToggle(id, done)) }} />
}

function HabitQuick({ onClose }: { onClose: () => void }) {
  const { colors } = useTheme()
  const today = useToday()
  const { settings } = useSettings()
  const { data, loading, error } = useTables('habits', 'habit_logs')
  const habits = useHabitRows(data.habits)
  const [toggle] = useAction((id: string, done: boolean) => api.setHabitStatus(id, today, done ? null : 'done'))
  const list = (habitsToday(habits, data.habit_logs, today, settings.week_starts_on) as HabitToday[]).filter((s) => !s.habit.archived_at && (s.due || s.today))
  return (
    <Sheet visible title="Complete habits" onClose={onClose}>
      <Txt muted>Tap to check in for today.</Txt>
      {loading ? <Txt muted>Loading…</Txt> : error ? <Txt muted>{error.message}</Txt> : list.length === 0 ? <Txt muted style={{ textAlign: 'center' }}>No habits due today. 🎉</Txt> : list.map((s) => <HabitCheck key={s.habit.id} s={s} onToggle={toggle} />)}
      <View style={{ height: 4, backgroundColor: colors.background }} />
    </Sheet>
  )
}

function WaterQuick({ onClose }: { onClose: () => void }) {
  const today = useToday()
  const { settings } = useSettings()
  const { rows: loaded } = useTable('health_logs')
  const rows = useHealthLogs(loaded)
  return <WaterSheet visible onClose={onClose} date={today} current={rows.find((h) => h.log_date === today)?.water_ml ?? 0} goal={settings.water_goal_ml} />
}
function WorkoutQuick({ onClose }: { onClose: () => void }) {
  const today = useToday()
  const { data } = useTables('routines', 'exercises')
  return <WorkoutForm visible workout={null} sets={[]} routines={data.routines} library={data.exercises} date={today} routineId={null} onClose={onClose} />
}

function NewEntry({ kind, onClose }: { kind: QuickKind; onClose: () => void }) {
  const today = useToday()
  if (kind === 'task') return <TaskForm visible task={null} defaultDate={today} onClose={onClose} />
  if (kind === 'expense') return <TransactionForm visible txn={null} defaultType="expense" today={today} onClose={onClose} />
  if (kind === 'application') return <ApplicationForm visible app={null} defaultStatus="interested" today={today} onClose={onClose} />
  return null
}

/** Opens the same forms the full screens use, from anywhere. Each is mounted only while open so its tables load on demand. */
export function QuickActionsProvider({ children }: { children: ReactNode }) {
  const [kind, setKind] = useState<QuickKind | null>(null)
  const close = useCallback(() => setKind(null), [])
  const value = useMemo(() => ({ open: setKind }), [])
  return (
    <Ctx.Provider value={value}>
      {children}
      {/* These may go by the rows saved on this phone, as Home does: a new entry opens on no stored row, and habits are only ticked. */}
      <FreshOnly.Provider value={false}>
        {kind ? <NewEntry kind={kind} onClose={close} /> : null}
        {kind === 'habit' ? <HabitQuick onClose={close} /> : null}
      </FreshOnly.Provider>
      {kind === 'water' ? <WaterQuick onClose={close} /> : null}
      {kind === 'study' ? <StudyStart onClose={close} /> : null}
      {kind === 'workout' ? <WorkoutQuick onClose={close} /> : null}
    </Ctx.Provider>
  )
}
