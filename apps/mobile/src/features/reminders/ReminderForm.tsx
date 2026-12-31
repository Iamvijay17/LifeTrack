import { useEffect } from 'react'
import { View } from 'react-native'
import { reminderEdit } from '@lifetrack/core/formChanges'
import { REMINDER_KINDS, REPEATS, withAnchorDay } from '@lifetrack/core/reminders'
import { PRIORITIES } from '@lifetrack/core/notifications'
import { blankReminder, reminderFormSchema, reminderToForm, reminderToPayload } from '@lifetrack/schemas'
import { timeStrInTz, todayStr } from '@lifetrack/utils'
import { api } from '../../data/client'
import { useSettings } from '../../hooks/useSettings'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, DateField, TimeField } from '../../ui/controls'
import { Button, Field } from '../../ui'
import type { RowOf } from '../../data/rows'

// A new time, or saving a reminder that is off, re-arms it.
const reminderRow = (v: Parameters<typeof reminderToPayload>[0]) => withAnchorDay(reminderToPayload(v))

export function ReminderForm({ visible, reminder, today, onClose }: { visible: boolean; reminder: RowOf<'reminders'> | null; today: string; onClose: () => void }) {
  const { settings } = useSettings()
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(reminderFormSchema, blankReminder(today))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(reminder ? reminderToForm(reminder) : blankReminder(today), reminder) }, [visible, reminder?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = reminderRow(v)
    if (reminder) await api.saveEdit('reminders', reminderEdit(edit(reminderRow)), row); else await api.addRow('reminders', newId, row)
    // A reminder that is already due notifies immediately, as on web (an explicit action, so no grace period). The sheet does not wait for that.
    const tz = settings.timezone
    void api.fireDueReminders(todayStr(tz), timeStrInTz(new Date(), tz), settings.notification_prefs, { tz }).catch(() => {})
    return true
  })
  return (
    <Sheet visible={visible} title={reminder ? 'Edit reminder' : 'New reminder'} onClose={onClose} {...guard} saving={pending} footer={<Button title={reminder ? 'Save changes' : 'Set reminder'} onPress={save} loading={pending} />}>
      <Field label="Remind me to" value={values.title} onChangeText={(t) => set('title', t)} error={errors.title} placeholder="e.g. Pay electricity bill" autoFocus={!reminder} maxLength={160} />
      <ChipGroup label="Type" value={values.kind} options={REMINDER_KINDS as { value: typeof values.kind; label: string }[]} onChange={(v) => set('kind', v)} />
      <ChipGroup label="Repeat" value={values.repeat} options={REPEATS as { value: typeof values.repeat; label: string }[]} onChange={(v) => set('repeat', v)} />
      <ChipGroup label="Priority (urgent breaks through quiet hours)" value={values.priority} options={PRIORITIES as { value: typeof values.priority; label: string }[]} onChange={(v) => set('priority', v)} />
      <DateField label="Date" value={values.remind_date} onChange={(v) => set('remind_date', v)} error={errors.remind_date} />
      <View style={{ flexDirection: 'row' }}><TimeField label={`Time (${settings.timezone})`} value={values.remind_time} onChange={(v) => set('remind_time', v)} error={errors.remind_time} /></View>
      <Field label="Note (optional)" value={values.body} onChangeText={(t) => set('body', t)} error={errors.body} placeholder="Anything you want to see with the reminder" multiline maxLength={500} />
    </Sheet>
  )
}
