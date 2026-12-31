import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { TIMEZONES, fmtDay, todayStr } from '@lifetrack/utils'
import { keepTouched } from '@lifetrack/core/healthWellness'
import { SCORE_CATEGORIES, normalizeWeights, validateScoreWeights } from '@lifetrack/core/score'
import { MAX_SLEEP_GOAL_MINUTES, MIN_SLEEP_GOAL_MINUTES, sleepGoalOf } from '@lifetrack/core/sleep'
import { DELETE_CONFIRM_WORD, displayNameSchema, focusPrefsFormSchema, passwordChangeSchema, preferencesFormSchema, preferencesToForm, preferencesToPayload } from '@lifetrack/schemas'
import { CURRENCIES } from '@lifetrack/utils'

import { store } from '../../data/client'
import { savedCopy } from '../../data/savedCopyDevice'
import { sync } from '../../data/syncDevice'
import { authService } from '../../lib/supabase'
import { useAction } from '../../hooks/useAction'
import { useDraft } from '../../hooks/useDraft'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSettings } from '../../hooks/useSettings'
import { useWanted } from '../../hooks/useWanted'
import { useZodForm } from '../../hooks/useZodForm'
import { openLink } from '../../lib/openLink'
import type { ScrollPage } from '../../lib/toTop'
import { useAuth } from '../../providers/AuthProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { ShowsFaults } from '../../ui/faults'
import { useUnsaved } from '../../ui/LeaveGuard'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, Segmented, SelectField } from '../../ui/controls'
import { Button, Card, Field, Txt } from '../../ui'
import { useTable } from '../../data/useTable'
import { toastSaved } from '../smart/SmartToast'
import { askAndSignOut } from '../sync/leaving'
import { useSyncStatus } from '../sync/WaitingSheet'
import { deletionWarning } from '../sync/words'

// Public site that hosts /privacy and /terms (stores require a public URL). PUBLIC value, inlined at build time.
const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/+$/, '')

export function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return <Card><Txt variant="heading">{title}</Txt>{desc ? <Txt variant="small" muted>{desc}</Txt> : null}<View style={{ gap: 12, marginTop: 6 }}>{children}</View></Card>
}

export function ProfileSection() {
  const { displayName } = useAuth()
  const { rows } = useTable('profiles')
  const [name, setName] = useState(displayName)
  useEffect(() => setName(displayName), [displayName])
  const [save, pending] = useAction(async () => {
    const r = displayNameSchema.safeParse(name)
    if (!r.success) throw new Error(r.error.issues[0].message)
    await authService!.updateDisplayName(r.data)
    if (rows[0]) await store.update('profiles', rows[0].id, { display_name: r.data }).catch(() => {})
    toastSaved('Profile saved')
  })
  const changed = name.trim() !== displayName
  useUnsaved(changed)
  return (
    <Section title="Profile">
      <Field label="Display name" value={name} onChangeText={setName} maxLength={80} />
      <Button title="Save" onPress={save} loading={pending} disabled={!changed} />
    </Section>
  )
}

type Theme = 'dark' | 'light' | 'system'
export function AppearanceSection() {
  const { settings, save } = useSettings()
  const { setPreference } = useTheme()
  const [theme, wantTheme] = useWanted(settings.theme)
  const [setTheme] = useAction(async (next: Theme) => {
    setPreference(next)
    try { await save({ theme: next }) } catch (e) { setPreference(settings.theme as Theme); throw e }
  }, { per: (next) => next })
  return (
    <Section title="Appearance" desc="Follows your account on every device.">
      <Segmented value={theme as Theme} onChange={(v) => { wantTheme(v, setTheme(v)) }} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} />
    </Section>
  )
}

/** `page`: the scroll view it is in, so that a field that is refused can be brought into view. */
export function PreferencesSection({ page }: { page?: RefObject<ScrollPage | null> }) {
  const { settings, save } = useSettings()
  const nowhere = useRef<ScrollPage>(null)
  const chain = useFieldChain(['daily_study_target_minutes', 'monthly_budget', 'water_goal_ml', 'steps_goal', 'sleep_goal'])
  const [refused, setRefused] = useState(0)
  const { values, errors, set, reset, validate } = useZodForm(preferencesFormSchema, preferencesToForm(settings))
  const goalText = String(sleepGoalOf(settings) / 60)
  const [sleepGoal, setSleepGoal] = useState(goalText)
  const [sleepError, setSleepError] = useState<string | undefined>()
  const shown = useRef({ form: preferencesToForm(settings), goal: goalText })
  // Another setting saved meanwhile, here or on another device, refreshes what was not touched and leaves what has been typed.
  useEffect(() => {
    const was = shown.current
    shown.current = { form: preferencesToForm(settings), goal: goalText }
    reset(keepTouched(values, was.form, shown.current.form) as typeof values)
    setSleepGoal((g) => (g === was.goal ? goalText : g))
  }, [settings.updated_at]) // eslint-disable-line react-hooks/exhaustive-deps -- only when the stored settings change; what is typed is read as it is then
  const [submit, pending] = useAction(async () => {
    const v = validate()
    const hours = Number(sleepGoal)
    const valid = hours * 60 >= MIN_SLEEP_GOAL_MINUTES && hours * 60 <= MAX_SLEEP_GOAL_MINUTES
    setSleepError(valid ? undefined : 'Enter 4 to 12 hours')
    if (!v || !valid) { setRefused((n) => n + 1); return }
    await save({ ...preferencesToPayload(v), habit_prefs: { ...settings.habit_prefs, sleep_goal_minutes: Math.round(hours * 60) } })
    shown.current = { form: values as typeof shown.current.form, goal: sleepGoal } // saved, so no longer "typed": it takes the stored spelling
    toastSaved('Preferences saved')
  })
  const tzs = (TIMEZONES as string[]).includes(settings.timezone) ? TIMEZONES : [settings.timezone, ...TIMEZONES]
  const dirty = JSON.stringify(values) !== JSON.stringify(preferencesToForm(settings)) || sleepGoal !== goalText
  useUnsaved(dirty)
  const num = (k: 'daily_study_target_minutes' | 'water_goal_ml' | 'steps_goal', label: string) =>
    <Field label={label} value={String(values[k] ?? '')} onChangeText={(t) => set(k, t)} error={errors[k]} keyboardType="number-pad" {...chain(k)} />
  return (
    <ShowsFaults refused={refused} list={page ?? nowhere}><Section title="Preferences" desc="All dates and daily totals use this timezone on every device.">
      <SelectField label={`Timezone (today there: ${fmtDay(todayStr(values.timezone))})`} value={values.timezone} options={(tzs as string[]).map((t) => ({ value: t, label: t }))} onChange={(v) => set('timezone', v)} error={errors.timezone} />
      <ChipGroup label="Currency" value={values.currency} options={Object.keys(CURRENCIES).map((c) => ({ value: c as 'INR' | 'USD' | 'EUR', label: `${c} (${CURRENCIES[c].symbol})` }))} onChange={(v) => set('currency', v)} />
      <ChipGroup label="Week starts on" value={String(values.week_starts_on)} options={[{ value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }]} onChange={(v) => set('week_starts_on', v)} />
      {num('daily_study_target_minutes', 'Daily study target (minutes)')}
      <Field label="Default monthly expense budget" value={values.monthly_budget} onChangeText={(t) => set('monthly_budget', t)} error={errors.monthly_budget} keyboardType="decimal-pad" placeholder="e.g. 30000" {...chain('monthly_budget')} />
      {num('water_goal_ml', 'Water goal (ml)')}
      {num('steps_goal', 'Daily steps goal')}
      <Field label="Sleep goal (hours)" value={sleepGoal} onChangeText={setSleepGoal} error={sleepError} keyboardType="decimal-pad" {...chain('sleep_goal')} />
      <Button title="Save preferences" onPress={submit} loading={pending} disabled={!dirty} />
    </Section></ShowsFaults>
  )
}

export function ScoreWeightsSection() {
  const { settings, save } = useSettings()
  const base = normalizeWeights(settings.score_weights) as Record<string, number>
  const [w, setW] = useDraft<Record<string, string | number>>('weights', settings.updated_at ?? '', base)
  const total = SCORE_CATEGORIES.reduce((a, c) => a + (Number(w[c.key]) || 0), 0)
  const dirty = SCORE_CATEGORIES.some((c) => Number(w[c.key]) !== base[c.key])
  useUnsaved(dirty)
  const chain = useFieldChain(SCORE_CATEGORIES.map((c) => c.key))
  const [submit, pending] = useAction(async () => { await save({ score_weights: validateScoreWeights(w) as Record<string, number> }); toastSaved('Score weights saved') })
  return (
    <Section title="Daily score weights" desc="Categories with nothing planned or logged that day are skipped and the remaining weights are re-balanced, so rest days are never penalised.">
      {SCORE_CATEGORIES.map((c) => (
        <Field key={c.key} label={`${c.label} — ${total > 0 ? Math.round(((Number(w[c.key]) || 0) / total) * 100) : 0}% of the total`} value={String(w[c.key] ?? '')} onChangeText={(t) => setW({ ...w, [c.key]: t })} keyboardType="number-pad" maxLength={3} {...chain(c.key)} />
      ))}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button title="Reset" variant="ghost" disabled={pending} onPress={() => setW({ learning: 25, career: 25, fitness: 20, habits: 15, health: 15 })} /></View>
        <View style={{ flex: 2 }}><Button title="Save weights" onPress={submit} loading={pending} disabled={!dirty} /></View>
      </View>
    </Section>
  )
}

export function FocusSection() {
  const { settings, save } = useSettings()
  const f = settings.focus_prefs as { short_break: number; long_break: number; long_every: number }
  const [v, setV] = useDraft('focus', settings.updated_at ?? '', { short_break: String(f.short_break), long_break: String(f.long_break), long_every: String(f.long_every) })
  const [submit, pending] = useAction(async () => {
    const r = focusPrefsFormSchema.safeParse(v)
    if (!r.success) throw new Error(r.error.issues[0].message)
    await save({ focus_prefs: r.data })
    toastSaved('Focus settings saved')
  })
  const dirty = (Object.keys(v) as (keyof typeof v)[]).some((k) => Number(v[k]) !== f[k])
  useUnsaved(dirty)
  const chain = useFieldChain(['short_break', 'long_break', 'long_every'])
  return (
    <Section title="Focus mode" desc="Break lengths for the Pomodoro timer.">
      <Field label="Short break (min)" value={v.short_break} onChangeText={(t) => setV({ ...v, short_break: t })} keyboardType="number-pad" maxLength={3} {...chain('short_break')} />
      <Field label="Long break (min)" value={v.long_break} onChangeText={(t) => setV({ ...v, long_break: t })} keyboardType="number-pad" maxLength={3} {...chain('long_break')} />
      <Field label="Long break every (sessions)" value={v.long_every} onChangeText={(t) => setV({ ...v, long_every: t })} keyboardType="number-pad" maxLength={2} {...chain('long_every')} />
      <Button title="Save" onPress={submit} loading={pending} disabled={!dirty} />
    </Section>
  )
}

export function AccountSection() {
  const { colors } = useTheme()
  const router = useRouter()
  const { email, session } = useAuth()
  const uid = session?.user?.id
  const unsaved = deletionWarning(useSyncStatus().total)
  const [pw, setPw] = useState({ current: '', a: '', b: '' })
  // The current one is asked for: "Forgot PIN?" takes the password, so whoever could set a new one on a phone that lies open would get past the PIN.
  const [changePw, changing] = useAction(async () => {
    const r = passwordChangeSchema.safeParse(pw)
    if (!r.success) throw new Error(r.error.issues[0].message)
    const { othersSignedOut } = await authService!.changePassword(pw.current, pw.a)
    setPw({ current: '', a: '', b: '' })
    toastSaved(othersSignedOut ? 'Password changed. Your other devices were signed out.' : 'Password changed')
  }, { errorTitle: 'Could not change the password' })
  const [emailLink, emailing] = useAction(async () => {
    await authService!.sendPasswordReset(email)
    toastSaved(`A link to set a new password is on its way to ${email}. Open it on this phone.`)
  }, { errorTitle: 'Could not send the link' })
  const chain = useFieldChain(['current', 'new', 'confirm'])
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [del, deleting] = useAction(async () => {
    await authService!.deleteAccount() // signing out clears the session; the auth guard returns to sign-in
    await savedCopy.wipe()
    if (uid) await sync.wipe(uid).catch(() => {}) // what is left cannot be opened by anybody
  }, { errorTitle: 'Could not delete your account' })
  return (
    <Section title="Account" desc={email}>
      <Field label="Current password" value={pw.current} onChangeText={(current) => setPw({ ...pw, current })} secureTextEntry autoComplete="current-password" textContentType="password" {...chain('current')} />
      <Field label="New password" value={pw.a} onChangeText={(a) => setPw({ ...pw, a })} secureTextEntry autoComplete="new-password" textContentType="newPassword" {...chain('new')} />
      <Field label="Confirm password" value={pw.b} onChangeText={(b) => setPw({ ...pw, b })} secureTextEntry autoComplete="new-password" {...chain('confirm')} />
      <Button title="Change password" variant="ghost" onPress={changePw} loading={changing} disabled={!pw.current || !pw.a} />
      <Button title="Forgot it? Email me a reset link" variant="ghost" onPress={emailLink} loading={emailing} />
      <View style={{ height: 1, backgroundColor: colors.border }} />
      <Button title="Security & Privacy" variant="ghost" onPress={() => router.push('/module/security' as never)} />
      <Button title="Sign out" variant="ghost" onPress={() => { void askAndSignOut(uid) }} />
      {WEB_URL ? <>
        <Button title="Privacy policy" variant="ghost" onPress={() => openLink(`${WEB_URL}/privacy`)} />
        <Button title="Terms of service" variant="ghost" onPress={() => openLink(`${WEB_URL}/terms`)} />
      </> : null}
      <Button title="Delete account…" variant="danger" onPress={() => { setTyped(''); setOpen(true) }} />
      <Sheet visible={open} title="Delete your account?" onClose={() => { if (!deleting) setOpen(false) }} saving={deleting} footer={<Button title="Delete everything" variant="danger" onPress={del} loading={deleting} disabled={typed !== DELETE_CONFIRM_WORD} />}>
        <Text style={{ color: colors.foreground }}>This permanently deletes your account and ALL of your data on every device. This cannot be undone.</Text>
        {unsaved ? <Text style={{ color: colors.danger }}>{unsaved}</Text> : null}
        <Field label={`Type ${DELETE_CONFIRM_WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
      </Sheet>
    </Section>
  )
}
