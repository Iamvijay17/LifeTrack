import { useState } from 'react'
import { z } from 'zod'
import { toAppError } from '@lifetrack/data'
import { passwordSchema } from '@lifetrack/schemas'
import { useFieldChain } from '../../hooks/useFieldChain'
import { authService } from '../../lib/supabase'
import { useTheme } from '../../providers/ThemeProvider'
import { Button, Field, Screen, Txt } from '../../ui'

const schema = z.object({ password: passwordSchema, confirm: z.string() }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })

/** The new password after the link from the email, the only place that sets one without asking for the current one. Shown instead of the app (Gate in app/_layout.tsx). */
export function NewPassword({ onDone }: { onDone: () => void }) {
  const { colors } = useTheme()
  const [v, setV] = useState({ password: '', confirm: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const chain = useFieldChain(['password', 'confirm'])

  const submit = async () => {
    setFormError('')
    const r = schema.safeParse(v)
    if (!r.success) { setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message]))); return }
    setErrors({}); setBusy(true)
    try { await authService!.updatePassword(r.data.password); onDone() } catch (e) { setFormError(toAppError(e).message); setBusy(false) }
  }
  return (
    <Screen>
      <Txt variant="title">New password</Txt>
      <Field label="New password" value={v.password} onChangeText={(password) => setV({ ...v, password })} error={errors.password} secureTextEntry autoComplete="new-password" {...chain('password')} />
      <Field label="Confirm password" value={v.confirm} onChangeText={(confirm) => setV({ ...v, confirm })} error={errors.confirm} secureTextEntry autoComplete="new-password" {...chain('confirm')} onSubmitEditing={submit} />
      {formError ? <Txt style={{ color: colors.danger }}>{formError}</Txt> : null}
      <Button title="Update password" onPress={submit} loading={busy} />
      <Button title="Keep the old one" variant="ghost" onPress={onDone} disabled={busy} />
    </Screen>
  )
}
