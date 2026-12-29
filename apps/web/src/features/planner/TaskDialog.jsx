import { z } from 'zod'
import { FormDialog } from '@/components/shared/FormDialog'
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form'
import { AlertsField, TimeSelect } from '@/features/calendar/fields'
import { useCalendarPrefs } from '@/features/calendar/calendarPrefs'
import { DEFAULT_DURATION } from '@/domain/calendar'
import { localDayMinutes, minutesToTime, timeToMinutes } from '@/lib/dates'
import { TASK_CATEGORIES, PRIORITIES } from '@/domain/defaults'
import { RECURRENCES } from '@/domain/recurrence'
import { optionalDay } from '@/lib/validation'
import { useDialogForm } from '@/hooks/useDialogForm'
import { useAction } from '@/hooks/useAction'
import { createTask, saveEdit } from '@/services/api'

const schema = z
  .object({
    title: z.string().trim().min(1, 'Give the task a title').max(200, 'Keep it under 200 characters'),
    notes: z.string().max(2000),
    category: z.enum(TASK_CATEGORIES),
    priority: z.enum(PRIORITIES.map((p) => p.value)),
    due_date: optionalDay,
    recurrence: z.enum(RECURRENCES.map((r) => r.value)),
    recurrence_until: optionalDay,
    timed: z.boolean(),
    start_time: z.string(),
    end_time: z.string(),
    alerts: z.array(z.number()).max(5, 'At most 5 alerts'),
  })
  .superRefine((v, ctx) => {
    if (v.recurrence !== 'none' && !v.due_date)
      ctx.addIssue({ code: 'custom', path: ['due_date'], message: 'Repeating tasks need a due date' })
    if (v.recurrence_until && v.due_date && v.recurrence_until < v.due_date)
      ctx.addIssue({ code: 'custom', path: ['recurrence_until'], message: 'End date must be after the due date' })
    if (v.timed && !v.due_date) ctx.addIssue({ code: 'custom', path: ['due_date'], message: 'Pick a date for the time' })
    if (v.timed && v.end_time <= v.start_time)
      ctx.addIssue({ code: 'custom', path: ['end_time'], message: 'End time must be after the start' })
  })

const toRow = ({ timed, alerts, ...v }) => ({
  ...v,
  due_date: v.due_date || null,
  recurrence_until: v.recurrence === 'none' ? null : v.recurrence_until || null,
  start_time: timed ? v.start_time : null,
  end_time: timed ? v.end_time : null,
  alert_minutes: [...alerts].sort((a, b) => a - b),
})

export function TaskDialog({ open, onOpenChange, task, defaultDate = '' }) {
  const { prefs } = useCalendarPrefs()
  const length = prefs.default_duration ?? DEFAULT_DURATION
  const endAfter = (start) => minutesToTime(Math.min(1439, timeToMinutes(start) + length))
  const blank = {
    title: '',
    notes: '',
    category: 'Personal',
    priority: 'medium',
    due_date: defaultDate,
    recurrence: 'none',
    recurrence_until: '',
    timed: false,
    start_time: '09:00',
    end_time: endAfter('09:00'),
    alerts: prefs.default_alert != null ? [prefs.default_alert] : [],
  }
  const fromTask = (t) => ({
    title: t.title,
    notes: t.notes ?? '',
    category: t.category,
    priority: t.priority,
    due_date: t.due_date ?? '',
    recurrence: t.recurrence,
    recurrence_until: t.recurrence_until ?? '',
    timed: !!t.start_time,
    start_time: t.start_time?.slice(0, 5) ?? '09:00',
    end_time: t.end_time?.slice(0, 5) ?? endAfter('09:00'),
    alerts: [...(t.alert_minutes ?? [])],
  })
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    edit,
    formState: { errors },
  } = useDialogForm({
    open,
    schema,
    record: task,
    recordKey: task?.id, // not the date: at midnight "today" changes under an open dialog
    valuesFor: () => (task ? fromTask(task) : blank),
  })
  const recurrence = watch('recurrence')
  const timed = watch('timed')
  const startTime = watch('start_time')
  const endTime = watch('end_time')
  const alerts = watch('alerts') ?? []
  const startReg = register('start_time')
  // A time added to today's task starts at the next full hour: a default that has already passed would mark the task late as soon as it is saved.
  const switchTime = (on) => {
    setValue('timed', on, { shouldDirty: true, shouldValidate: !!errors.end_time })
    if (!on || task?.start_time) return
    const now = localDayMinutes(Date.now(), prefs.timezone)
    if (getValues('due_date') !== now.date) return
    const start = minutesToTime(Math.min(23 * 60, (Math.floor(now.minutes / 60) + 1) * 60))
    setValue('start_time', start)
    setValue('end_time', endAfter(start))
  }
  // Moving the start keeps the length, as it does on the calendar.
  const moveStart = (e) => {
    const { start_time, end_time } = getValues()
    const kept = timeToMinutes(end_time) - timeToMinutes(start_time)
    startReg.onChange(e)
    const next = timeToMinutes(e.target.value) + (kept > 0 ? kept : length)
    setValue('end_time', minutesToTime(Math.min(1439, next)), { shouldDirty: true })
  }

  const [save, pending] = useAction(
    async (v) => {
      if (task) await saveEdit('tasks', edit(toRow), toRow(v))
      else await createTask(toRow(v))
      onOpenChange(false)
    },
    { success: task ? 'Task updated' : 'Task added' },
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={task ? 'Edit task' : 'New task'}
      pending={pending}
      onSubmit={handleSubmit(save)}
      submitLabel={task ? 'Save changes' : 'Add task'}
    >
      <Field label="Title" error={errors.title?.message}>
        <Input autoFocus placeholder="What needs to get done?" {...register('title')} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Select {...register('category')}>
            {TASK_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" error={errors.priority?.message}>
          <Select {...register('priority')}>
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due date" error={errors.due_date?.message}>
          <Input type="date" {...register('due_date')} />
        </Field>
        <Field label="Repeat" error={errors.recurrence?.message}>
          <Select {...register('recurrence')}>
            {RECURRENCES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
        <span className="text-sm font-medium">Set a time</span>
        <Switch checked={!!timed} label="Set a time" onChange={switchTime} />
      </div>
      {timed && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <TimeSelect prefs={prefs} current={startTime} {...startReg} onChange={moveStart} />
          </Field>
          <Field label="To" error={errors.end_time?.message}>
            <TimeSelect prefs={prefs} current={endTime} {...register('end_time')} />
          </Field>
        </div>
      )}
      <AlertsField value={alerts} onChange={(next) => setValue('alerts', next, { shouldDirty: true })} error={errors.alerts?.message} />
      {recurrence !== 'none' && (
        <Field label="Repeat until (optional)" error={errors.recurrence_until?.message}>
          <Input type="date" {...register('recurrence_until')} />
        </Field>
      )}
      <Field label="Notes" error={errors.notes?.message}>
        <Textarea {...register('notes')} />
      </Field>
    </FormDialog>
  )
}
