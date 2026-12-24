import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { completionOf, formFields, planSave, sectionOf, skipKey, validateSection } from '@lifetrack/core/setupCompletion'
import { FormDialog } from '@/components/shared/FormDialog'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useToday } from '@/hooks/useToday'
import { CURRENCIES } from '@/lib/money'
import { ContextualTooltip } from './ContextualTooltip'
import { applySetupOps } from './actions'
import { useOverlaySlot } from './overlay'
import { showSmartToast } from './SmartToast'
import { bannerActions, closeSmartModal, pushLocalBanner, useSmartModal } from './state'
import { useSetup } from './useSetup'

const INPUT_MODE = { money: 'decimal', number: 'decimal' }

/**
 * Asks for exactly the details that are missing in one area of setup, and nothing else.
 * The fields are decided when the form opens and then held still, so a refresh in the background can never make a field vanish under someone typing.
 * Saving checks the answers, writes them through the app's normal data layer, and the banner goes away by itself because the same rules that raised it
 * now find nothing missing. "Don't ask again" records that the person chose not to say, which banners respect from then on.
 */
export function MissingInfoModal() {
  const modal = useSmartModal()
  // Mounted only while open, so the data it reads (goals, health logs) is not loaded for anyone who never opens it.
  return modal?.modal === 'missing-info' && sectionOf(modal.section) ? (
    <MissingInfoForm key={modal.section} sectionKey={modal.section} />
  ) : null
}

/** A text input with an optional currency sign in front. `Field` hands it the id and aria props, which must land on the input itself so the label is linked to it. */
function Control({ prefix, ...props }) {
  return (
    <div className="relative">
      {prefix && (
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{prefix}</span>
      )}
      <Input {...props} className={prefix ? 'pl-8' : undefined} />
    </div>
  )
}

function MissingInfoForm({ sectionKey }) {
  const granted = useOverlaySlot('missing-info', true, { priority: 50 })
  const setup = useSetup()
  const today = useToday()
  const section = sectionOf(sectionKey)
  const [fields, setFields] = useState([])
  const [values, setValues] = useState({})
  const [errors, setErrors] = useState({})
  const frozen = useRef(null)

  // Decide the fields once per opening, as soon as the data is known.
  useEffect(() => {
    if (!granted) {
      frozen.current = null
      return
    }
    if (frozen.current || !setup.ready) return
    const list = formFields(setup.snapshot, section.key, { state: setup.state })
    frozen.current = section.key
    if (!list.length) {
      showSmartToast({ id: `done:${section.key}`, tone: 'success', title: `${section.label} is already complete` })
      return closeSmartModal()
    }
    setFields(list)
    setValues({})
    setErrors({})
  }, [granted, setup.ready, setup.snapshot, setup.state, section])

  const [save, saving] = useAction(async () => {
    const keys = fields.map((f) => f.key)
    const { ok, errors: found, clean } = validateSection(section.key, values, keys, setup.snapshot.settings?.habit_prefs?.routine)
    if (!ok) return setErrors(found)
    setErrors({})
    const ops = planSave(section.key, clean, { settings: setup.snapshot.settings, today })
    await applySetupOps(ops, setup.snapshot.settings)
    // What was typed is now the answer, so any earlier "don't ask again" for these fields no longer applies.
    const wasSkipped = keys.map((k) => skipKey(section.key, k)).filter((k) => setup.state.skipped[k]?.on)
    if (wasSkipped.length) bannerActions.skip(wasSkipped, false)
    closeSmartModal()
    // The data layer has the new values (the writes above updated it), so the same rules now say what is left.
    const after = completionOf({ ...setup.snapshot, ...afterSnapshot(setup.snapshot, section.key, clean, ops, today) }, setup.state, {
      closed: setup.closed,
    })
    if (after.complete) {
      pushLocalBanner({
        key: 'setup:complete',
        kind: 'success',
        title: 'Your profile is complete',
        body: 'LifeTrack now has everything it asked for. Thank you!',
        primary: null,
        secondary: null,
      })
      showSmartToast({
        id: 'setup:complete',
        tone: 'success',
        title: 'Setup complete',
        description: 'Everything LifeTrack asked for is in.',
      })
    } else
      showSmartToast({
        id: `saved:${section.key}`,
        tone: 'success',
        title: `${section.label} saved`,
        description: `${after.percent}% of your setup is done.`,
      })
  })

  const skip = () => {
    bannerActions.skip(
      fields.map((f) => skipKey(section.key, f.key)),
      true,
    )
    closeSmartModal()
    showSmartToast({
      id: `skip:${section.key}`,
      tone: 'info',
      title: 'Okay, we won’t ask again',
      description: 'You can add it any time from the setup checklist in Settings.',
    })
  }

  if (!granted || !section || !fields.length) return null
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && closeSmartModal()}
      title={section.title}
      description={section.blurb}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      pending={saving}
      submitLabel="Save"
      extraFooter={
        <Button type="button" variant="ghost" onClick={skip} disabled={saving}>
          Don’t ask again
        </Button>
      }
    >
      {fields.map((f, i) => (
        <Field key={f.key} label={f.label} error={errors[f.key]}>
          {f.kind === 'time' ? (
            <Input type="time" value={values[f.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          ) : (
            <Control
              prefix={f.kind === 'money' ? (CURRENCIES[setup.snapshot.settings.currency]?.symbol ?? '₹') : null}
              autoFocus={i === 0}
              inputMode={INPUT_MODE[f.kind]}
              autoComplete="off"
              placeholder={f.placeholder}
              value={values[f.key] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            />
          )}
        </Field>
      ))}
      {fields.length > 1 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Only what is missing is asked for.
        </p>
      )}
      {/* In the flow of the form: a floating hint over the footer button would cover the field above it. */}
      <ContextualTooltip
        inline
        id="skip-setup"
        text="“Don’t ask again” stops banners for these details. You can still add them from the setup checklist in Settings."
      />
    </FormDialog>
  )
}

/**
 * The snapshot as it is once the writes are in, for the "what is left" message. The live data layer is the real source (and what removes the banner);
 * this only lets the message be right in the same instant, before the refreshed rows have been delivered.
 */
function afterSnapshot(snapshot, sectionKey, clean, ops, today) {
  const next = {}
  for (const op of ops) {
    if (op.auth === 'display_name') next.displayName = op.value
    else if (op.table === 'user_settings') next.settings = { ...snapshot.settings, ...(next.settings ?? {}), ...op.row }
    else if (op.table === 'health_logs') next.healthLogs = [...snapshot.healthLogs, { log_date: today, weight_kg: op.row.weight_kg }]
    else if (op.table === 'goals') next.goals = [...snapshot.goals, op.row]
  }
  return next
}
