import { memo, useEffect, useMemo } from 'react'
import { Pressable, Switch, Text, View } from 'react-native'
import { ALERT_CHOICES, CALENDAR_CATEGORIES, EVENT_COLORS, PRIORITY_META, alertLabel, categoryMeta, zoneOfItem } from '@lifetrack/core/calendar'
import { REPEAT_PRESETS, describeRule } from '@lifetrack/core/calendarRecurrence'
import { LINK_TYPES, blankValues, moveStart, ruleChanged, ruleFromValues, toPayload, valuesFromItem } from '@lifetrack/core/calendarForm'
import { RECURRENCES } from '@lifetrack/core/recurrence'
import { calendarItemFormSchema } from '@lifetrack/schemas'
import { fmtDay, weekday } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useTables } from '../../hooks/useTables'
import { useZodForm } from '../../hooks/useZodForm'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { Chip, ChipGroup, DateField, Segmented, SelectField, TimeField } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'
import { useScope } from './ScopeSheet'
import type { CalendarItem, CalendarPrefs } from '../../lib/coreTypes'
import type { z } from 'zod'
import type { Insert } from '../../data/rows'

export type FormState = { item: CalendarItem } | { item?: undefined; date: string }
type Values = z.input<typeof calendarItemFormSchema>
type FormProps = { values: Values; errors: Record<string, string>; set: <K extends keyof Values>(key: K, value: Values[K]) => void }

const COLOR_NAMES: Record<string, string> = { '#8B5CF6': 'Violet', '#6366F1': 'Indigo', '#38BDF8': 'Sky blue', '#14B8A6': 'Teal', '#10B981': 'Green', '#84CC16': 'Lime', '#F59E0B': 'Amber', '#F97316': 'Orange', '#EF4444': 'Red', '#EC4899': 'Pink', '#94A3B8': 'Grey' }
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const UNITS = [['daily', 'day'], ['weekly', 'week'], ['monthly', 'month'], ['yearly', 'year']] as const
const ENDS: { value: Values['ends']; label: string }[] = [{ value: 'never', label: 'Never' }, { value: 'on', label: 'On a date' }, { value: 'after', label: 'After a number of times' }]
const toggled = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
const longDate = (d: string) => fmtDay(d, 'd MMM yyyy')

function Problem({ text }: { text?: string }) {
  const { colors } = useTheme()
  return text ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{text}</Text> : null
}
function Group({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  const { colors } = useTheme()
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.foreground, fontWeight: '500' }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>
      <Problem text={error} />
    </View>
  )
}

function RepeatFields({ values: v, errors, set, weekStart }: FormProps & { weekStart: number }) {
  const event = v.kind === 'event'
  const start = v.start_date
  const rule = v.repeat === 'none' || !start ? null : ruleFromValues(v, start)
  // A weekly custom rule starts with the start date's weekday chosen, so it is valid until the user changes it.
  const withDay = (repeat: Values['repeat'], freq: string) => { if (repeat === 'custom' && freq === 'weekly' && !v.r_weekdays.length && start) set('r_weekdays', [weekday(start)]) }
  const plural = Number(v.r_interval) === 1 ? '' : 's'
  return (
    <>
      <SelectField label="Repeat" value={v.repeat} options={event ? REPEAT_PRESETS : RECURRENCES} onChange={(x) => { const repeat = x as Values['repeat']; set('repeat', repeat); withDay(repeat, v.r_freq) }} />
      {event && v.repeat === 'custom' ? (
        <>
          <Field label="Repeat every" value={String(v.r_interval)} onChangeText={(t) => set('r_interval', t)} error={errors.r_interval} keyboardType="number-pad" maxLength={2} />
          <ChipGroup label="Unit" value={v.r_freq} options={UNITS.map(([value, l]) => ({ value, label: `${l}${plural}` }))} onChange={(x) => { set('r_freq', x); withDay('custom', x) }} />
          {v.r_freq === 'weekly' ? (
            <Group label="On" error={errors.r_weekdays}>
              {WEEKDAYS.map((_, i) => (i + weekStart) % 7).map((d) => <Chip key={d} label={WEEKDAYS[d]} selected={v.r_weekdays.includes(d)} onPress={() => set('r_weekdays', toggled(v.r_weekdays, d))} />)}
            </Group>
          ) : null}
          {v.r_freq === 'monthly' && start ? (
            <ChipGroup label="On" value={v.r_monthly} onChange={(x) => set('r_monthly', x)} options={[
              { value: 'date', label: `Day ${Number(start.slice(8))} of the month` },
              { value: 'weekday', label: describeRule({ freq: 'monthly', monthlyBy: 'weekday' }, start).replace('Every month on', 'The') },
            ]} />
          ) : null}
        </>
      ) : null}
      {v.repeat !== 'none' ? (
        <>
          <ChipGroup label="Repeat ends" value={v.ends} onChange={(x) => set('ends', x)} options={ENDS.filter((x) => event || x.value !== 'after')} />
          {v.ends === 'on' ? <DateField label="Last day" value={v.ends_on} onChange={(x) => set('ends_on', x)} error={errors.ends_on} /> : null}
          {v.ends === 'after' && event ? <Field label="Times" value={String(v.ends_after)} onChangeText={(t) => set('ends_after', t)} error={errors.ends_after} keyboardType="number-pad" maxLength={3} /> : null}
        </>
      ) : null}
      {rule ? <Txt variant="small" muted>{describeRule(rule, start, longDate)}</Txt> : null}
    </>
  )
}

// These groups are memoised (`set` is stable) so typing a title does not re-render dozens of chips on every key.
const ColorField = memo(function ColorField({ value, auto, set }: { value: string; auto: string; set: FormProps['set'] }) {
  const { colors } = useTheme()
  return (
    <Group label="Colour">
      <Chip label="Match category" color={auto} selected={!value} onPress={() => set('color', '')} />
      {EVENT_COLORS.map((c: string) => (
        <Pressable key={c} accessibilityRole="button" accessibilityLabel={COLOR_NAMES[c] ?? c} accessibilityState={{ selected: value === c }} onPress={() => set('color', c)}
          style={{ width: 44, height: 40, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: value === c ? colors.foreground : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c }} />
          </View>
        </Pressable>
      ))}
    </Group>
  )
})

const AlertsField = memo(function AlertsField({ alerts, error, set }: { alerts: number[]; error?: string; set: FormProps['set'] }) {
  const offsets = [...new Set([...ALERT_CHOICES.map((c) => c.value), ...alerts])].sort((a, b) => a - b)
  return (
    <Group label="Alerts (up to 5)" error={error}>
      {offsets.map((m) => <Chip key={m} label={alertLabel(m)} selected={alerts.includes(m)} onPress={() => set('alerts', toggled(alerts, m))} />)}
    </Group>
  )
})

/** The record this event is about. The record itself is not changed; the event only points at it. */
const LinkFields = memo(function LinkFields({ type, id, error, set }: { type: Values['link_type']; id: string; error?: string; set: FormProps['set'] }) {
  const { data } = useTables('goals', 'learning_topics', 'job_applications', 'routines')
  const records: Record<string, { value: string; label: string }[]> = {
    goal: data.goals.filter((g) => g.status === 'active' || g.id === id).map((g) => ({ value: g.id, label: g.title })),
    topic: data.learning_topics.filter((t) => !t.archived || t.id === id).map((t) => ({ value: t.id, label: `${t.group_name} · ${t.name}` })),
    application: data.job_applications.filter((a) => !['rejected', 'withdrawn'].includes(a.status) || a.id === id).map((a) => ({ value: a.id, label: `${a.company} · ${a.job_title}` })),
    routine: data.routines.filter((r) => !r.archived_at || r.id === id).map((r) => ({ value: r.id, label: r.name })),
  }
  const options = records[type] ?? []
  return (
    <>
      <SelectField label="Linked to" value={type} options={LINK_TYPES} onChange={(x) => { set('link_type', x as Values['link_type']); set('link_id', '') }} />
      {type ? <SelectField label="Which one" value={id} options={options} placeholder={options.length ? 'Choose…' : 'Nothing to link yet'} error={error} onChange={(x) => set('link_id', x)} /> : null}
    </>
  )
})

/**
 * Create or edit an event or a task, with the fields, checks and repeat rules of the web calendar (both come from the shared packages).
 * `state` is { item } to edit something on the calendar, or { date } for something new on that day.
 */
export function ItemForm({ state, prefs, today, onClose }: { state: FormState | null; prefs: CalendarPrefs; today: string; onClose: (savedOn?: string) => void }) {
  const item = state?.item ?? null
  const initial = useMemo(() => (item ? valuesFromItem(item) : blankValues({ kind: 'event', at: { date: state && 'date' in state ? state.date : today }, prefs, today })) as Values, [state]) // eslint-disable-line react-hooks/exhaustive-deps -- once per opening, so typing is never overwritten
  const { values, errors, set, reset, validate, edit } = useZodForm(calendarItemFormSchema, initial)
  const v = values
  useEffect(() => { if (state) reset(initial, item?.row) }, [state]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [askScope, scopeSheet] = useScope()

  // An existing event keeps the zone it was planned in: its times are shown in that zone, so they must be read back in it too.
  const tz = item ? zoneOfItem(item, prefs.timezone) : prefs.timezone
  const [save, pending] = useSheetSave(state, (day: string) => onClose(day || undefined), async (newId) => {
    const valid = validate()
    if (!valid) return
    const { kind, values: row } = toPayload(valid, { tz }) as { kind: string; values: Insert<'tasks'> & Insert<'calendar_events'> }
    if (!item) await (kind === 'task' ? api.createTask : api.createCalendarEvent)({ ...row, id: newId })
    else if (kind === 'task') await api.saveEdit('tasks', edit((x) => (toPayload(x, { tz }) as { values: object }).values), row)
    else if (item.kind === 'event') {
      const scope = item.row.rrule ? await askScope('edit', { ruleChanged: ruleChanged(item, row.rrule, valid.start_date) }) : 'all'
      if (!scope) return // cancelled: the form stays open with everything typed
      await api.saveCalendarEvent(item.row, row, { scope, occurrenceDate: item.occurrenceDate })
    }
    return valid.start_date
  })

  if (!state) return <Sheet visible={false} title="" onClose={() => onClose()}>{null}</Sheet>
  const event = v.kind === 'event'
  const timed = event ? !v.all_day : v.timed
  const patch = (next: Values) => { for (const k of ['start_date', 'start_time', 'end_date', 'end_time'] as const) if (next[k] !== v[k]) set(k, next[k]) }
  const setKind = (kind: 'event' | 'task') => {
    set('kind', kind)
    if (kind === 'event') { if (!v.end_date) set('end_date', v.start_date); return }
    if (v.repeat === 'custom') set('repeat', 'none')
    if (v.ends === 'after') set('ends', 'never')
  }
  const f: FormProps = { values: v, errors, set }
  return (
    <Sheet visible title={`${item ? 'Edit' : 'New'} ${event ? 'event' : 'task'}`} onClose={() => onClose()}
      footer={(
        <View style={{ gap: 6 }}>
          {Object.keys(errors).length ? <Problem text="Check the fields marked above." /> : null}
          <Button title={item ? 'Save changes' : event ? 'Add event' : 'Add task'} onPress={() => { save() }} loading={pending} />
        </View>
      )}>
      {item ? null : <Segmented value={v.kind as 'event' | 'task'} onChange={setKind} options={[{ value: 'event', label: 'Event' }, { value: 'task', label: 'Task' }]} />}
      {item?.kind === 'event' && event && item.row.rrule ? <Txt variant="small" muted>This repeats. You will choose how far a change reaches when you save.</Txt> : null}
      <Field label="Title" value={v.title} onChangeText={(t) => set('title', t)} error={errors.title} placeholder={event ? 'Add a title' : 'What needs to get done?'} autoFocus={!item} returnKeyType="done" maxLength={200} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 }}>
        <Txt>{event ? 'All day' : 'Set a time'}</Txt>
        <Switch accessibilityLabel={event ? 'All day' : 'Set a time'} value={event ? v.all_day : v.timed} onValueChange={(on) => set(event ? 'all_day' : 'timed', on)} />
      </View>
      <DateField label={event ? 'Starts' : 'Date'} value={v.start_date} onChange={(d) => patch(moveStart(v, { start_date: d }))} error={errors.start_date} clearable={!event} />
      {event ? <DateField label="Ends" value={v.end_date} onChange={(d) => set('end_date', d)} error={errors.end_date} /> : null}
      {timed ? (
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <TimeField label="Start time" value={v.start_time} onChange={(t) => patch(moveStart(v, { start_time: t }))} error={errors.start_time} />
          <TimeField label="End time" value={v.end_time} onChange={(t) => set('end_time', t)} error={errors.end_time} />
        </View>
      ) : null}
      {event ? <Txt variant="small" muted>Times are in {tz}.{item ? '' : ' Change your timezone in Settings.'}</Txt> : null}
      <RepeatFields {...f} weekStart={prefs.week_starts_on} />
      <AlertsField alerts={v.alerts} error={errors.alerts} set={f.set} />
      <SelectField label="Category" value={v.category} options={CALENDAR_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))} onChange={(x) => set('category', x as Values['category'])} />
      {event && v.category === 'custom' ? <Field label="Category name" value={v.category_label} onChangeText={(t) => set('category_label', t)} error={errors.category_label} placeholder="e.g. Reading club" maxLength={40} /> : null}
      <ChipGroup label="Priority" value={v.priority as string} options={Object.entries(PRIORITY_META).map(([value, p]) => ({ value, label: p.label }))} onChange={(x) => set('priority', x as Values['priority'])} />
      <ColorField value={v.color} auto={categoryMeta(v.category).color} set={f.set} />
      <Field label="Location" value={v.location} onChangeText={(t) => set('location', t)} error={errors.location} placeholder="Add a place or a link" maxLength={200} />
      {event ? <LinkFields type={v.link_type} id={v.link_id} error={errors.link_id} set={f.set} /> : null}
      <Field label="Notes" value={v.description} onChangeText={(t) => set('description', t)} error={errors.description} multiline numberOfLines={3} style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} />
      {scopeSheet}
    </Sheet>
  )
}
