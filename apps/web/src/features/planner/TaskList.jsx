import {
  CalendarArrowUp,
  CalendarCheck,
  CalendarPlus,
  Clock,
  Pencil,
  Play,
  Repeat,
  SkipForward,
  Trash2,
  XCircle,
  RotateCcw,
} from 'lucide-react'
import { useState } from 'react'
import { CheckButton } from '@/components/shared/CheckButton'
import { Strike } from '@/components/shared/Strike'
import { Leaving, m, spring } from '@/components/motion/primitives'
import { Badge } from '@/components/ui/misc'
import { Menu } from '@/components/ui/menu'
import { recurrenceLabel } from '@/domain/recurrence'
import { cn } from '@/lib/utils'
import { addDays, fmtClock, fmtDay, timeToMinutes } from '@/lib/dates'
import { useCalendarPrefs } from '@/features/calendar/calendarPrefs'
import { asLabel } from '@lifetrack/utils'
import { toast } from 'sonner'
import { setTaskStatus } from '@/services/api'
import * as store from '@/hooks/store'
import { useAction } from '@/hooks/useAction'
import { useConfirm } from '@/components/shared/Confirm'

const PRIORITY_TONE = { urgent: 'danger', high: 'danger', medium: 'warning', low: 'neutral' }
const PRIORITY_MARK = { urgent: 'bg-danger', high: 'bg-danger', medium: 'bg-warning', low: 'bg-muted-foreground/40' }

export function TaskRow({ task, today, onEdit, showDue, rowProps }) {
  const confirm = useConfirm()
  const [setStatus, pending] = useAction((s) => setTaskStatus(task, s, today))
  const [del] = useAction(() => store.remove('tasks', task.id), { success: 'Task deleted' })
  const { prefs } = useCalendarPrefs()
  const [undoMove] = useAction((date) => store.update('tasks', task.id, { due_date: date }))
  // A moved task keeps its time of day; only the date changes.
  const [moveTo] = useAction(async (date, label) => {
    const before = task.due_date
    await store.update('tasks', task.id, { due_date: date })
    toast.success(`Moved to ${label}`, { action: { label: 'Undo', onClick: () => undoMove(before) } })
  })
  const done = task.status === 'done'
  const inactive = task.status === 'cancelled' || task.status === 'skipped'
  const overdue = !done && !inactive && task.due_date && task.due_date < today
  return (
    // The same `layoutId` everywhere, so a task glides from Pending into Completed instead of vanishing and reappearing.
    <m.li
      layout="position"
      layoutId={`task-${task.id}`}
      exit={{ opacity: 0, x: -16, transition: { duration: 0.18 } }}
      transition={spring.snappy}
      {...rowProps}
      className={cn(
        'group relative flex items-center gap-3 rounded-lg border border-transparent px-2 py-2 transition-colors duration-150 hover:border-border hover:bg-muted/30',
        pending && 'opacity-60',
      )}
    >
      {inactive || task.status === 'in_progress' ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => setStatus('done')}
          aria-label={`Complete "${task.title}"`}
          className="lt-press -my-2 -ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground md:m-0 md:h-8 md:w-8"
        >
          {inactive ? <XCircle className="h-5 w-5" /> : <Clock className="h-5 w-5 text-warning" />}
        </button>
      ) : (
        <CheckButton
          tickId={task.id}
          done={done}
          disabled={pending}
          onToggle={() => setStatus(done ? 'pending' : 'done')}
          label={done ? `Mark "${task.title}" as not done` : `Complete "${task.title}"`}
          className="-my-2 -ml-2 md:m-0"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className={cn('line-clamp-2 break-words text-sm transition-colors', (done || inactive) && 'text-muted-foreground')}>
          {!done && !inactive && (
            <span aria-hidden className={cn('mr-2 inline-block h-1.5 w-1.5 -translate-y-px rounded-full', PRIORITY_MARK[task.priority])} />
          )}
          <Strike done={done || inactive} tickId={task.id}>
            {task.title}
          </Strike>
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {task.start_time && (
            <Badge>
              <Clock className="h-3 w-3" />
              {fmtClock(timeToMinutes(task.start_time.slice(0, 5)), prefs.time_format === '12h')}
            </Badge>
          )}
          <Badge tone="primary">{task.category}</Badge>
          {task.priority !== 'medium' && <Badge tone={PRIORITY_TONE[task.priority]}>{asLabel(task.priority)}</Badge>}
          {task.status === 'in_progress' && <Badge tone="warning">In progress</Badge>}
          {task.status === 'skipped' && <Badge>Skipped</Badge>}
          {task.status === 'cancelled' && <Badge>Cancelled</Badge>}
          {task.recurrence !== 'none' && (
            <Badge>
              <Repeat className="h-3 w-3" />
              {recurrenceLabel(task.recurrence)}
            </Badge>
          )}
          {(showDue || overdue) && task.due_date && (
            <Badge tone={overdue ? 'danger' : 'neutral'}>
              {overdue ? 'Overdue · ' : ''}
              {fmtDay(task.due_date, 'd MMM')}
            </Badge>
          )}
        </div>
      </div>
      <Menu
        label={`Actions for ${task.title}`}
        items={[
          {
            label: 'Move to today',
            icon: CalendarCheck,
            hidden: done || inactive || task.due_date === today,
            onClick: () => moveTo(today, 'today'),
          },
          {
            label: 'Move to tomorrow',
            icon: CalendarArrowUp,
            hidden: done || inactive || task.due_date === addDays(today, 1),
            onClick: () => moveTo(addDays(today, 1), 'tomorrow'),
          },
          {
            label: 'Move to next week',
            icon: CalendarPlus,
            hidden: done || inactive,
            onClick: () => moveTo(addDays(today, 7), 'next week'),
          },
          {
            label: 'Start',
            icon: Play,
            hidden: done || inactive || task.status === 'in_progress',
            onClick: () => setStatus('in_progress'),
          },
          { label: 'Skip', icon: SkipForward, hidden: done || inactive, onClick: () => setStatus('skipped') },
          { label: 'Cancel task', icon: XCircle, hidden: done || inactive, onClick: () => setStatus('cancelled') },
          { label: 'Reopen', icon: RotateCcw, hidden: !(done || inactive), onClick: () => setStatus('pending') },
          { label: 'Edit', icon: Pencil, onClick: () => onEdit(task) },
          {
            label: 'Delete',
            icon: Trash2,
            danger: true,
            onClick: async () => {
              if (
                await confirm({
                  title: 'Delete this task?',
                  description: task.recurrence !== 'none' ? 'Only this occurrence is deleted.' : task.title,
                })
              )
                del()
            },
          },
        ]}
      />
    </m.li>
  )
}

export function TaskSection({ title, tasks, today, onEdit, showDue, hint, empty, rowProps, exists }) {
  // Deleting the last row would take the section with it, leaving nothing to animate, so the section stays until the row has left.
  // A row that only moved to another section is different: it glides there, and this one goes at once.
  const [shown, setShown] = useState(tasks)
  if (tasks.length && shown !== tasks) setShown(tasks)
  const deleted = !tasks.length && shown.length > 0 && !!exists && !shown.some((t) => exists(t.id))
  const showList = tasks.length > 0 || deleted
  if (!showList && !empty) return null
  return (
    <section>
      <h2 className="lt-eyebrow mb-1.5 flex items-center gap-2">
        {title}
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums tracking-normal">{tasks.length}</span>
      </h2>
      {hint && <p className="mb-1 text-xs text-muted-foreground">{hint}</p>}
      {showList ? (
        <ul>
          <Leaving onExitComplete={() => !tasks.length && setShown([])}>
            {tasks.map((t) => (
              <TaskRow key={t.id} task={t} today={today} onEdit={onEdit} showDue={showDue} rowProps={rowProps?.(t)} />
            ))}
          </Leaving>
        </ul>
      ) : (
        <p className="px-2 py-3 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  )
}
