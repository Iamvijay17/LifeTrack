import { useEffect, useState } from 'react'
import { z } from 'zod'
import { AlertTriangle } from 'lucide-react'
import { FormDialog } from '@/components/shared/FormDialog'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useDialogForm } from '@/hooks/useDialogForm'
import { clockInTz } from '@/lib/dates'
import { requiredDay } from '@/lib/validation'
import { saveTimeEntry } from '@/services/timeAuditApi'
import { AppError } from '@/services/errors'
import { toast } from 'sonner'
import { localParts, timesFromForm } from '@lifetrack/core/timeAudit'
import { columnsOf, fieldValue, mins } from './format'

const schema = z.object({
  date: requiredDay(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a start time'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Pick an end time'),
  category: z.string().min(1, 'Pick a category'),
  note: z.string().max(500, 'At most 500 characters'),
})

const roundDown = (ms, step = 5) => Math.floor(ms / (step * 60_000)) * step * 60_000

/**
 * Add or edit a block of time. A clash with another entry is explained in place, and when part of the block is free the person can choose
 * "Shorten to the free time": nothing else is ever changed behind their back. `range` prefills a gap from the day list.
 */
export function EntryDialog({ open, onOpenChange, entry, range, date, options, tz, nowMs }) {
  const running = !!entry && !entry.end_at
  const [clash, setClash] = useState(null)
  useEffect(() => {
    if (open) setClash(null)
  }, [open, entry?.id])

  const blank = () => {
    if (range) {
      const p = localParts(range, tz)
      return { date: p.date, startTime: p.startTime, endTime: p.endTime, category: 'work', note: '' }
    }
    const end = roundDown(nowMs)
    const dayEnd = date === localParts({ start_at: new Date(nowMs).toISOString() }, tz).date
    // Just after midnight the hour before now started yesterday.
    return dayEnd
      ? {
          date: localParts({ start_at: new Date(end - 60 * 60_000).toISOString() }, tz).date,
          startTime: clockInTz(end - 60 * 60_000, tz),
          endTime: clockInTz(end, tz),
          category: 'work',
          note: '',
        }
      : { date, startTime: '09:00', endTime: '10:00', category: 'work', note: '' }
  }
  const fromEntry = (e) => {
    const p = localParts(e, tz)
    return { date: p.date, startTime: p.startTime, endTime: p.endTime || '', category: fieldValue(e), note: e.note ?? '' }
  }
  const {
    register,
    handleSubmit,
    watch,
    edit,
    formState: { errors },
  } = useDialogForm({
    open,
    record: entry,
    schema: running ? schema.extend({ endTime: z.string() }) : schema,
    recordKey: `${entry?.id ?? 'new'}|${range?.start_at ?? ''}|${date}`,
    valuesFor: () => (entry ? fromEntry(entry) : blank()),
  })
  const v = watch()
  // Asked of the times that would be saved: an untouched block under a minute long shows the same start and end but does not cross midnight.
  const times = running ? null : timesFromForm(entry ?? range, v, tz)
  const span = times && localParts(times, tz)
  const past = !!span && span.endDate !== span.date

  const toRow = (values, from = null) => {
    const times = timesFromForm(from ?? range, values, tz)
    if (!times) throw new AppError('Check the date and the times.')
    return { ...columnsOf(values.category), note: values.note, start_at: times.start_at, ...(running ? {} : { end_at: times.end_at }) }
  }
  const [save, pending] = useAction(async (values, fit = false) => {
    const from = entry ? edit(toRow) : null
    const row = toRow(values, from?.row)
    try {
      await saveTimeEntry(entry ?? null, row, { fit, tz, nowMs: Date.now(), before: from?.before })
    } catch (e) {
      if (e?.code === '23P01' && e.overlaps) {
        setClash({ message: e.message, fit: e.fit, values })
        return false
      }
      throw e
    }
    toast.success(entry ? 'Time updated' : fit ? 'Saved in the free time' : 'Time logged')
    onOpenChange(false)
    return true
  })

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={entry ? 'Edit time' : 'Add time'}
      description="Log a block of time you already lived. Two entries cannot share the same time."
      pending={pending}
      onSubmit={handleSubmit((vals) => {
        setClash(null)
        return save(vals)
      })}
      submitLabel={entry ? 'Save changes' : 'Log time'}
    >
      <Field label="Category" error={errors.category?.message}>
        <Select {...register('category')}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Date the block starts" error={errors.date?.message}>
        <Input type="date" {...register('date')} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start" error={errors.startTime?.message}>
          <Input type="time" {...register('startTime')} />
        </Field>
        {running ? (
          <Field label="End" hint="Still running. Stop the timer to set the end.">
            <Input type="time" value="" disabled placeholder="Running" onChange={() => {}} />
          </Field>
        ) : (
          <Field label="End" error={errors.endTime?.message}>
            <Input type="time" {...register('endTime')} />
          </Field>
        )}
      </div>
      {past && (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          The end is not after the start, so this block crosses midnight and ends the next day.
        </p>
      )}
      <Field label="Note (optional)" error={errors.note?.message}>
        <Textarea rows={2} {...register('note')} />
      </Field>
      {clash && (
        <div role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="time-clash">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
            <span>{clash.message}</span>
          </p>
          {clash.fit ? (
            <Button size="sm" variant="outline" loading={pending} onClick={() => save(clash.values, true)}>
              Shorten to the free time ({clockInTz(Date.parse(clash.fit.start_at), tz)}–{clockInTz(Date.parse(clash.fit.end_at), tz)},{' '}
              {mins((Date.parse(clash.fit.end_at) - Date.parse(clash.fit.start_at)) / 60_000)})
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              None of that time is free. Pick other times, or edit the entry that is already there.
            </p>
          )}
        </div>
      )}
    </FormDialog>
  )
}
