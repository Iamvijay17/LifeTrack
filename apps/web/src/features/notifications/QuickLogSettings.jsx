import { useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, Droplets, Plus, X } from 'lucide-react'
import {
  MAX_ITEMS,
  QUICK_INTERVALS,
  QUICK_TYPES,
  WEEKDAY_LABELS,
  addTime,
  addValue,
  changeType,
  defaultQuickLog,
  moveValue,
  newQuickLogId,
  quickLogsOf,
  quickType,
  removeItem,
  removeTime,
  removeValue,
  setSkip,
  summary,
  toggleDay,
  upsertItem,
  validateQuickLog,
  valueLabel,
  valueSlots,
} from '@lifetrack/core/quickLog'
import { SettingsSection } from '@/components/shared/SettingsSection'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Switch } from '@/components/ui/form'
import { useSettings } from '@/hooks/useSettings'
import { fmtTimeOfDay } from '@/lib/dates'
import { toAppError } from '@/services/errors'
import { cn } from '@/lib/utils'

const Chip = ({ on, children, ...p }) => (
  <button
    type="button"
    aria-pressed={on}
    className={cn(
      'h-9 rounded-full border px-3 text-[13px]',
      on ? 'border-primary-solid bg-primary-solid/15 font-medium' : 'border-border text-muted-foreground hover:bg-muted/50',
    )}
    {...p}
  >
    {children}
  </button>
)

/**
 * Quick-log reminders: a notification that asks one question with answer buttons ("+250 ml", "+500 ml", Skip) and logs the answer when a button is tapped,
 * without opening the app. The list is saved with the account (habit_prefs.quick_logs), so the phone shows and edits the same one. The Android app delivers them.
 */
export function QuickLogSettings() {
  const { settings, save } = useSettings()
  const items = quickLogsOf(settings)
  const [editing, setEditing] = useState(null) // { item, isNew }
  const [saving, setSaving] = useState(false)

  const persist = async (list) => {
    setSaving(true)
    try {
      await save({ habit_prefs: { ...settings.habit_prefs, quick_logs: list } })
      return true
    } catch (e) {
      toast.error(`Couldn't save the quick-log reminders: ${toAppError(e).message}`)
      return false
    } finally {
      setSaving(false)
    }
  }
  const add = (type) => setEditing({ item: defaultQuickLog(type, newQuickLogId(items)), isNew: true })

  return (
    <SettingsSection
      icon={Droplets}
      title="Quick-log reminders"
      desc="A notification that asks a question with answer buttons. Tap a button and it is logged without opening LifeTrack."
    >
      <p className="text-xs text-muted-foreground">
        You choose the question, the buttons and their values, and when it asks. The notifications arrive in the LifeTrack Android app; this
        list is the same one you see there.
      </p>
      {items.length === 0 && !editing && <p className="text-sm text-muted-foreground">Nothing yet. Add one below.</p>}
      <ul className="space-y-1">
        {items.map((it) => (
          <li key={it.id} className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted/40">
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              aria-label={`Edit ${it.question}`}
              onClick={() => setEditing({ item: it, isNew: false })}
            >
              <p className="truncate text-sm font-medium">{it.question}</p>
              <p className="truncate text-xs text-muted-foreground">
                {quickType(it.type)?.label} · {summary(it)}
              </p>
            </button>
            <Switch checked={it.on} label={`${it.question} on`} onChange={(on) => persist(upsertItem(items, { ...it, on }))} />
          </li>
        ))}
      </ul>
      {!editing && (
        <div className="flex flex-wrap gap-2">
          {QUICK_TYPES.map((t) => (
            <Button key={t.value} variant="outline" size="sm" disabled={items.length >= MAX_ITEMS} onClick={() => add(t.value)}>
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> {t.label}
            </Button>
          ))}
        </div>
      )}
      {editing && (
        <Editor
          key={editing.item.id}
          initial={editing.item}
          isNew={editing.isNew}
          saving={saving}
          onCancel={() => setEditing(null)}
          onSave={async (item) => {
            if (await persist(upsertItem(items, item))) setEditing(null)
          }}
          onDelete={async () => {
            if (await persist(removeItem(items, editing.item.id))) setEditing(null)
          }}
        />
      )}
    </SettingsSection>
  )
}

function Editor({ initial, isNew, saving, onCancel, onSave, onDelete }) {
  const [item, setItem] = useState(initial)
  const [custom, setCustom] = useState('')
  const [newTime, setNewTime] = useState('') // the picker reports the hour and the minute one after the other, so a time is added with its own button
  const t = quickType(item.type)
  const errors = validateQuickLog(item)
  const valid = Object.keys(errors).length === 0
  const set = (patch) => setItem({ ...item, ...patch })
  const setSchedule = (patch) => setItem({ ...item, schedule: { ...item.schedule, ...patch } })
  const left = t.suggested.filter((v) => !item.values.includes(v))
  const usual = item.type === 'water' && item.auto
  const room = item.values.length < valueSlots(item)

  return (
    <div
      className="space-y-4 rounded-lg border border-border p-4"
      role="group"
      aria-label={isNew ? 'New quick-log reminder' : 'Edit quick-log reminder'}
    >
      {isNew && (
        <Field label="What it logs">
          <Select value={item.type} onChange={(e) => setItem(changeType(item, e.target.value))}>
            {QUICK_TYPES.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Question" error={errors.question}>
        <Input value={item.question} maxLength={80} onChange={(e) => set({ question: e.target.value })} />
      </Field>

      <div className="space-y-2">
        <p className="text-[13px] font-medium">Buttons</p>
        {item.type === 'water' && (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">Use the amounts I log most (from my last 30 days)</p>
            <Switch checked={item.auto} label="Use my usual amounts" onChange={(auto) => set({ auto })} />
          </div>
        )}
        {!usual && (
          <>
            <ul className="space-y-1">
              {item.values.map((v, i) => (
                <li key={v} className="flex items-center gap-1">
                  <span className="flex-1 text-sm">{valueLabel(item.type, v)}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${valueLabel(item.type, v)} earlier`}
                    disabled={i === 0}
                    onClick={() => setItem(moveValue(item, i, -1))}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${valueLabel(item.type, v)} later`}
                    disabled={i === item.values.length - 1}
                    onClick={() => setItem(moveValue(item, i, 1))}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${valueLabel(item.type, v)}`}
                    onClick={() => setItem(removeValue(item, i))}
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            {room && left.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {left.map((v) => (
                  <Chip key={v} on={false} onClick={() => setItem(addValue(item, v))}>
                    + {valueLabel(item.type, v)}
                  </Chip>
                ))}
              </div>
            )}
            {item.type !== 'mood' && room && (
              <div className="flex items-end gap-2">
                <Field label={`Another value${t.unit ? ` (${t.unit})` : ''}`} className="flex-1">
                  <Input inputMode="decimal" value={custom} maxLength={6} onChange={(e) => setCustom(e.target.value)} />
                </Field>
                <Button
                  variant="outline"
                  disabled={!custom}
                  onClick={() => {
                    const next = addValue(item, custom.replace(',', '.'))
                    if (next !== item) {
                      setItem(next)
                      setCustom('')
                    } else
                      toast.error(
                        `Use ${t.min} to ${t.max}${t.unit ? ' ' + t.unit : ''}${t.step !== 1 ? ` in steps of ${t.step}` : ''}, and not one that is already there.`,
                      )
                  }}
                >
                  Add
                </Button>
              </div>
            )}
          </>
        )}
        {errors.values && (
          <p role="alert" className="text-xs text-danger">
            {errors.values}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Show a Skip button (without it a third button fits)</p>
          <Switch checked={item.skip} label="Show a Skip button" onChange={(skip) => setItem(setSkip(item, skip))} />
        </div>
      </div>

      <Field label="When">
        <Select value={item.schedule.mode} onChange={(e) => setSchedule({ mode: e.target.value })}>
          <option value="every">Every so often</option>
          <option value="times">At set times</option>
        </Select>
      </Field>
      {item.schedule.mode === 'every' ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Every">
            <Select value={String(item.schedule.every)} onChange={(e) => setSchedule({ every: Number(e.target.value) })}>
              {QUICK_INTERVALS.map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </Select>
          </Field>
          <Field label="From" error={errors.from}>
            <Input type="time" value={item.schedule.from} onChange={(e) => setSchedule({ from: e.target.value })} />
          </Field>
          <Field label="Until" error={errors.to}>
            <Input type="time" value={item.schedule.to} onChange={(e) => setSchedule({ to: e.target.value })} />
          </Field>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {item.schedule.times.map((time) => (
              <Chip key={time} on aria-label={`Remove ${fmtTimeOfDay(time)}`} onClick={() => setItem(removeTime(item, time))}>
                {fmtTimeOfDay(time)} ✕
              </Chip>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <Field label="Add a time" error={errors.times} className="max-w-[10rem] flex-1">
              <Input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
            </Field>
            <Button
              variant="outline"
              disabled={!newTime}
              onClick={() => {
                setItem(addTime(item, newTime))
                setNewTime('')
              }}
            >
              Add time
            </Button>
          </div>
        </div>
      )}
      <div className="space-y-2">
        <p className="text-[13px] font-medium">Days</p>
        <div className="flex flex-wrap gap-2">
          {WEEKDAY_LABELS.map((label, d) => (
            <Chip key={label} on={item.days.includes(d)} onClick={() => setItem(toggleDay(item, d))}>
              {label}
            </Chip>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        It stays quiet in your quiet hours, and once today’s answer is in (water: when the daily goal is reached).
      </p>
      <div className="flex flex-wrap gap-2">
        <Button loading={saving} disabled={!valid} onClick={() => onSave(item)}>
          Save
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {!isNew && (
          <Button variant="destructive" onClick={onDelete} disabled={saving}>
            Delete
          </Button>
        )}
      </div>
    </div>
  )
}
