import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Flame, Plus } from 'lucide-react'
import { SelectionBar, useContextMenu, usePageContextMenu, useSelection } from '@/components/context-menu'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataGate, EmptyState } from '@/components/shared/states'
import { DateNav } from '@/components/shared/DateNav'
import { Checkbox } from '@/components/ui/form'
import { Leaving, itemExit, Stagger, StaggerItem } from '@/components/motion/primitives'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/misc'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { summarizeHabits } from '@/domain/habits'
import { celebrate } from '@/lib/celebrate'
import { lazyFile } from '@/lib/lazyFile'
import { habitBulkItems, habitItems, habitsPageItems } from './contextMenu'
import { HabitRow } from './HabitRow'
import { HabitsNumbers, HabitsOverview } from './HabitsOverview'
import { ConsistencyView } from './ConsistencyView'
import { ConsistencyCard } from './ConsistencyCard'
import { PerHabitStats } from './PerHabitStats'
import { useHabits } from './useHabits'

// The form brings the validation library, which the page does not wait for.
const HabitDialog = lazyFile(() => import('./HabitDialog')).dialog('HabitDialog')

export default function HabitsPage() {
  const today = useToday()
  const { settings } = useSettings()
  const weekStartsOn = settings.week_starts_on
  const { stats, habits, logs, loading, error, refetch } = useHabits(today, weekStartsOn)
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'consistency' ? 'consistency' : 'today'
  const setView = (v) => setParams(v === 'today' ? {} : { view: v }, { replace: true })
  const [date, setDate] = useState(null)
  const day = date ?? today
  const [dialog, setDialog] = useState({ open: false, habit: null })
  const [showArchived, setShowArchived] = useState(false)

  const { active, doneOnDay, longest, bestCurrent, avg30 } = summarizeHabits(stats, day)
  // On a phone the check-ins come before the streak numbers: ticking today's habits is what the page is opened for.
  const wide = useIsDesktop()
  const numbers = <HabitsNumbers bestCurrent={bestCurrent} longest={longest} avg30={avg30} />
  const visible = stats.filter((s) => showArchived || !s.habit.archived_at)
  const newHabit = () => setDialog({ open: true, habit: null })
  // The Command Center's "Create habit" arrives as ?new=1.
  useEffect(() => {
    if (params.get('new') !== '1') return
    setDialog({ open: true, habit: null })
    const next = new URLSearchParams(params)
    next.delete('new') // keep the rest (e.g. view=consistency)
    setParams(next, { replace: true })
  }, [params, setParams])
  const menu = useContextMenu()
  const sel = useSelection(useMemo(() => visible.map((s) => s.habit.id), [visible]))
  const bulk = (ids) => habitBulkItems(ids.map((id) => stats.find((s) => s.habit.id === id)).filter(Boolean), { date: day })
  usePageContextMenu(() => habitsPageItems({ newHabit }))
  const rowProps = (s) => ({
    ...sel.itemProps(s.habit.id),
    ...menu.bind(
      () => {
        const ids = sel.targets(s.habit.id)
        return ids.length > 1
          ? bulk(ids)
          : habitItems(s, { date: day, onEdit: (habit) => setDialog({ open: true, habit }), select: sel.add })
      },
      { label: `Actions for ${s.habit.name}` },
    ),
  })

  // Finishing the last habit of the day earns confetti, but only at the moment it happens, not every time a finished day is opened.
  const remaining = day === today && !loading ? active.length - doneOnDay : null
  const wasRemaining = useRef(null)
  useEffect(() => {
    if (wasRemaining.current > 0 && remaining === 0) celebrate()
    wasRemaining.current = remaining
  }, [remaining])

  return (
    <>
      <PageHeader
        inline
        title="Habits"
        description="One tap a day builds the streak."
        actions={
          <Button onClick={newHabit}>
            <Plus className="h-4 w-4" />
            New habit
          </Button>
        }
      />
      <DataGate loading={loading} error={error} onRetry={refetch}>
        {active.length === 0 && stats.length === 0 ? (
          <EmptyState
            icon={Flame}
            title="Build your first habit"
            description="Daily, weekly or on specific days. Check in with one tap and watch the streak grow."
            action={<Button onClick={newHabit}>Create a habit</Button>}
          />
        ) : (
          <div className="space-y-5">
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: 'today', label: 'Check-ins' },
                { value: 'consistency', label: 'Consistency' },
              ]}
            />
            {view === 'consistency' ? (
              <ConsistencyView stats={stats} habits={habits} logs={logs} today={today} weekStartsOn={weekStartsOn} />
            ) : (
              <>
                <HabitsOverview
                  active={active}
                  day={day}
                  today={today}
                  weekStartsOn={weekStartsOn}
                  doneOnDay={doneOnDay}
                  onSelect={setDate}
                >
                  {wide && numbers}
                </HabitsOverview>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <DateNav date={day} onChange={setDate} today={today} />
                  <Checkbox
                    checked={showArchived}
                    onChange={setShowArchived}
                    label="Show archived"
                    className="min-h-10 text-xs text-muted-foreground md:min-h-0"
                  />
                </div>
                <Stagger as="ul" gap={0.04} className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  <Leaving>
                    {visible.map((s) => (
                      <StaggerItem as="li" key={s.habit.id} layout="position" exit={itemExit}>
                        <HabitRow
                          s={s}
                          date={day}
                          today={today}
                          onEdit={(habit) => setDialog({ open: true, habit })}
                          ctxProps={rowProps(s)}
                        />
                      </StaggerItem>
                    ))}
                  </Leaving>
                </Stagger>
                {!wide && <div className="grid grid-cols-2 gap-3">{numbers}</div>}
                <ConsistencyCard active={active} today={today} weekStartsOn={weekStartsOn} selected={day} onSelect={setDate} />
                <PerHabitStats active={active} />
              </>
            )}
          </div>
        )}
      </DataGate>
      <SelectionBar selection={sel} noun="habit" build={() => bulk([...sel.selected])} />
      <HabitDialog open={dialog.open} habit={dialog.habit} today={today} onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))} />
    </>
  )
}
