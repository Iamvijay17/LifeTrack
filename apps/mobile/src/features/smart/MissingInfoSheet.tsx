import { useEffect, useRef, useState } from 'react'
import { Text } from 'react-native'
import { CURRENCIES } from '@lifetrack/utils'
import { completionOf, formFields, planSave, sectionOf, skipKey, validateSection } from '@lifetrack/core/setupCompletion'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useToday } from '../../hooks/useToday'
import { useTheme } from '../../providers/ThemeProvider'
import { Sheet } from '../../ui/Sheet'
import { TimeField } from '../../ui/controls'
import { Button, Field } from '../../ui'
import { applySetupOps } from './actions'
import { showSmartToast } from './SmartToast'
import { bannerActions, closeSmartModal, pushLocalBanner, useOverlaySlot, useSmartModal } from './state'
import { useSetup } from './useSetup'
import type { Settings } from '../../hooks/useSettings'
import type { SetupField, SetupOp } from './types'

/**
 * Asks for exactly the details that are missing in one area of setup, and nothing else. The fields are decided when the sheet opens and then held
 * still, so a background refresh can never make a field vanish under someone typing. Saving checks the answers, writes them through the app's normal
 * data layer, and the banner goes away by itself because the same rules that raised it now find nothing missing. "Don't ask again" records that the
 * person chose not to say, which banners respect from then on.
 */
export function MissingInfoSheet() {
  const modal = useSmartModal()
  if (modal?.modal !== 'missing-info' || !modal.section || !sectionOf(modal.section)) return null
  return <MissingInfoForm key={modal.section} sectionKey={modal.section} />
}

const KEYBOARD: Record<string, 'decimal-pad' | 'default'> = { money: 'decimal-pad', number: 'decimal-pad' }

function MissingInfoForm({ sectionKey }: { sectionKey: string }) {
  const { colors } = useTheme()
  const granted = useOverlaySlot('missing-info', true, { priority: 50 })
  const setup = useSetup()
  const today = useToday()
  const section = sectionOf(sectionKey)!
  const [fields, setFields] = useState<SetupField[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const frozen = useRef<string | null>(null)

  // Decide the fields once per opening, as soon as the data is known.
  useEffect(() => {
    if (!granted) { frozen.current = null; return }
    if (frozen.current || !setup.ready) return
    const list = formFields(setup.snapshot, section.key, { state: setup.state })
    frozen.current = section.key
    if (!list.length) {
      showSmartToast({ id: `done:${section.key}`, tone: 'success', title: `${section.label} is already complete` })
      closeSmartModal()
      return
    }
    setFields(list); setValues({} as Record<string, string>); setErrors({} as Record<string, string>)
  }, [granted, setup.ready, setup.snapshot, setup.state, section])

  const [save, saving] = useSheetSave(true, closeSmartModal, async (newId) => {
    const keys = fields.map((f) => f.key)
    const { ok, errors: found, clean } = validateSection(section.key, values, keys, setup.snapshot.settings?.habit_prefs?.routine)
    if (!ok) { setErrors(found as Record<string, string>); return }
    setErrors({})
    const ops = planSave(section.key, clean, { settings: setup.snapshot.settings, today }) as SetupOp[]
    await applySetupOps(ops, setup.snapshot.settings, newId)
    // What was typed is now the answer, so any earlier "don't ask again" for these fields no longer applies.
    const wasSkipped = keys.map((k) => skipKey(section.key, k)).filter((k) => setup.state.skipped[k]?.on)
    if (wasSkipped.length) bannerActions.skip(wasSkipped, false)
    const after = completionOf({ ...setup.snapshot, ...afterSnapshot(setup.snapshot, ops, today) }, setup.state, { closed: setup.closed })
    if (after.complete) {
      pushLocalBanner({ key: 'setup:complete', kind: 'success', title: 'Your profile is complete', body: 'LifeTrack now has everything it asked for. Thank you!', primary: null, secondary: null })
      showSmartToast({ id: 'setup:complete', tone: 'success', title: 'Setup complete', description: 'Everything LifeTrack asked for is in.' })
    } else showSmartToast({ id: `saved:${section.key}`, tone: 'success', title: `${section.label} saved`, description: `${after.percent}% of your setup is done.` })
    return true
  })

  const skip = () => {
    bannerActions.skip(fields.map((f) => skipKey(section.key, f.key)), true)
    closeSmartModal()
    showSmartToast({ id: `skip:${section.key}`, tone: 'info', title: 'Okay, we won’t ask again', description: 'You can add it any time from the setup checklist in Settings.' })
  }

  if (!granted || !fields.length) return null
  const symbol = (CURRENCIES as Record<string, { symbol: string }>)[setup.snapshot.settings.currency]?.symbol ?? '₹'
  const set = (k: string, v: string) => setValues((cur) => ({ ...cur, [k]: v }))
  return (
    <Sheet visible title={section.title} onClose={closeSmartModal} unsaved={Object.values(values).some(Boolean)} saving={saving} footer={<Button title="Save" onPress={save} loading={saving} />}>
      <Text style={{ color: colors.mutedForeground, fontSize: 14 }}>{section.blurb}</Text>
      {fields.map((f, i) => f.kind === 'time'
        ? <TimeField key={f.key} label={f.label} value={values[f.key] ?? ''} onChange={(v) => set(f.key, v)} error={errors[f.key]} />
        : <Field key={f.key} label={f.kind === 'money' ? `${f.label} (${symbol})` : f.label} value={values[f.key] ?? ''} onChangeText={(t) => set(f.key, t)} error={errors[f.key]} keyboardType={KEYBOARD[f.kind] ?? 'default'} placeholder={f.placeholder} autoComplete="off" autoFocus={i === 0} />)}
      {fields.length > 1 ? <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>Only what is missing is asked for.</Text> : null}
      <Button title="Don’t ask again" variant="ghost" onPress={skip} disabled={saving} />
    </Sheet>
  )
}

/** The snapshot as it is once the writes are in, for the "what is left" message. The live data layer is the real source; this only lets the message be right in the same instant. */
function afterSnapshot(snapshot: ReturnType<typeof useSetup>['snapshot'], ops: SetupOp[], today: string) {
  const next: { displayName?: string; settings?: Settings; healthLogs?: object[]; goals?: object[] } = {}
  for (const op of ops) {
    if (op.auth === 'display_name') next.displayName = op.value
    else if (op.table === 'user_settings') next.settings = { ...snapshot.settings, ...next.settings, ...op.row }
    else if (op.table === 'health_logs') next.healthLogs = [...snapshot.healthLogs, { log_date: today, weight_kg: op.row.weight_kg }]
    else if (op.table === 'goals') next.goals = [...snapshot.goals, op.row]
  }
  return next
}
