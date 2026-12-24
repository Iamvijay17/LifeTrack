import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, Switch, Text, View } from 'react-native'
import { CATEGORIES, LEAD_CHOICES, categoryEnabled, inQuietHours, quietEndsAtMs, validateSettings } from '@lifetrack/core/notifications'
import { toAppError } from '@lifetrack/data'
import { useTheme } from '../../providers/ThemeProvider'
import { ChipGroup, TimeField } from '../../ui/controls'
import { Card, Txt } from '../../ui'
import type { NotificationSettings, SettingsPatch } from './settingsWriter'

const leadLabel = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : m < 1440 ? `${m / 60} hours` : '1 day')
const failed = (e: unknown) => Alert.alert('Could not save your notification settings', toAppError(e).message)

function Row({ title, desc, value, onChange }: { title: string; desc?: string; value: boolean; onChange: (v: boolean) => void }) {
  const { colors } = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.foreground, fontSize: 16 }}>{title}</Text>
        {desc ? <Txt variant="small" muted>{desc}</Txt> : null}
      </View>
      <Switch accessibilityLabel={title} value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  )
}
const changed = <T extends object>(next: T, was: T) =>
  Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k as keyof T]))) as Partial<T>
const Times = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', gap: 10 }}>{children}</View>

/**
 * The settings the website stores for notifications: quiet hours, smart notifications and the categories. Changes save as they are made. Times are edited
 * in a draft, and only a draft that makes sense is saved; what is wrong with it is said next to the field. A save that fails puts the form back.
 */
export function NotificationPreferences({ settings, prefs, tz, now, when, onSettings, onCategory }: {
  settings: NotificationSettings; prefs: Record<string, boolean>; tz: string; now: number; when: (ms: number, nowMs?: number) => string
  onSettings: (patch: SettingsPatch) => Promise<unknown>; onCategory: (kind: string, on: boolean) => Promise<unknown>
}) {
  const [draft, setDraft] = useState(settings)
  const saved = useRef(settings)
  saved.current = settings
  const saving = useRef(0)
  // While a save is under way the draft is ahead of the account, so what arrives meanwhile must not undo a newer edit.
  useEffect(() => { if (!saving.current) setDraft(settings) }, [settings])
  const errors: { quiet_from?: string; quiet_to?: string; morning?: string; evening?: string } = validateSettings(draft)

  const edit = async ({ quiet, ...patch }: SettingsPatch) => {
    const next = { ...draft, ...patch, quiet: { ...draft.quiet, ...quiet } }
    setDraft(next)
    if (Object.keys(validateSettings(next)).length) return
    // Everything that differs, not only this field: an earlier edit may have waited for this one to make sense.
    const { quiet: quietDiffers, ...changes } = changed(next, settings)
    const toSave: SettingsPatch = { ...changes, ...patch }
    if (quiet || quietDiffers) toSave.quiet = { ...changed(next.quiet, settings.quiet), ...quiet }
    saving.current++
    let error: unknown = null
    try { await onSettings(toSave) } catch (e) { error = e }
    saving.current--
    if (error) { if (!saving.current) setDraft(saved.current); failed(error) }
  }
  const editQuiet = (quiet: Partial<NotificationSettings['quiet']>) => edit({ quiet })
  const quietUntil = inQuietHours(settings, now, tz) ? quietEndsAtMs(settings, now, tz) : null

  return (<>
    <Card>
      <Txt variant="heading">Quiet hours</Txt>
      <Txt variant="small" muted>Hold pushes and pop-ups overnight, on every device. Notifications still arrive in your inbox.</Txt>
      <Row title="Turn on quiet hours" desc={quietUntil ? `Quiet right now, until ${when(quietUntil, now)}.` : undefined} value={draft.quiet.enabled} onChange={(enabled) => { editQuiet({ enabled }) }} />
      {draft.quiet.enabled ? (<>
        <Times>
          <TimeField label="From" value={draft.quiet.from} error={errors.quiet_from} onChange={(from) => { editQuiet({ from }) }} />
          <TimeField label="Until" value={draft.quiet.to} error={errors.quiet_to} onChange={(to) => { editQuiet({ to }) }} />
        </Times>
        <Row title="Let urgent notifications through" desc="Reminders you mark Urgent still reach you." value={draft.quiet.allow_urgent} onChange={(allow_urgent) => { editQuiet({ allow_urgent }) }} />
      </>) : null}
    </Card>
    <Card>
      <Txt variant="heading">Smart notifications</Txt>
      <Txt variant="small" muted>Nudges created from what’s on in your tasks, habits, fitness, bills and more. With push on for this device they also arrive while LifeTrack is closed.</Txt>
      <Row title="Create notifications from my modules" desc="One summary at a time, never one per item." value={draft.smart} onChange={(smart) => { edit({ smart }) }} />
      {draft.smart ? (<>
        <Times>
          <TimeField label="Morning summary" value={draft.morning} error={errors.morning} onChange={(morning) => { edit({ morning }) }} />
          <TimeField label="Evening check-in" value={draft.evening} error={errors.evening} onChange={(evening) => { edit({ evening }) }} />
        </Times>
        <ChipGroup label="Interview heads-up, before it starts" value={String(draft.lead_minutes)} options={LEAD_CHOICES.map((m: number) => ({ value: String(m), label: leadLabel(m) }))} onChange={(v) => { edit({ lead_minutes: Number(v) }) }} />
        <Row title="Remind me to log my day" desc="In the evening, if you have not logged expenses, food or health today." value={draft.log_nudge} onChange={(log_nudge) => { edit({ log_nudge }) }} />
      </>) : null}
    </Card>
    <Card>
      <Txt variant="heading">Categories</Txt>
      <Txt variant="small" muted>Turn a category off and its reminders and nudges stop everywhere: this phone, your other devices and the website.</Txt>
      {CATEGORIES.filter((c) => c.value !== 'system').map((c) => <Row key={c.value} title={c.label} value={categoryEnabled(prefs, c.value)} onChange={(on) => { onCategory(c.value, on).catch(failed) }} />)}
    </Card>
  </>)
}
