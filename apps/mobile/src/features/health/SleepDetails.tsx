import { useState } from 'react'
import { Text, View } from 'react-native'
import { REFRESHED_LABELS, SLEEP_DISTURBANCES, SLEEP_NUMBER_FIELDS, SLEEP_QUALITY_LABELS } from '@lifetrack/utils'
import type { HealthForm } from '@lifetrack/schemas'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useTheme } from '../../providers/ThemeProvider'
import { Chip } from '../../ui/controls'
import { Button, Field, Txt } from '../../ui'

/** A 1-5 rating. Pressing the chosen number again clears it: every rating is optional. */
export function Rating({ label, hint, value, names, onChange }: { label: string; hint: string; value: string; names?: readonly string[]; onChange: (v: string) => void }) {
  const { colors } = useTheme()
  return (
    <View style={{ gap: 6, marginTop: 8 }}>
      <Text style={{ color: colors.foreground, fontWeight: '500' }}>{label} <Text style={{ color: colors.mutedForeground, fontWeight: '400', fontSize: 13 }}>{names && value ? names[Number(value) - 1] : hint}</Text></Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[1, 2, 3, 4, 5].map((n) => <Chip key={n} label={String(n)} about={names ? `${label}, ${names[n - 1]}` : label} selected={value === String(n)} onPress={() => onChange(value === String(n) ? '' : String(n))} />)}
      </View>
    </View>
  )
}

type Set = <K extends keyof HealthForm>(key: K, value: HealthForm[K]) => void

/** Sleep quality, then the optional details folded away so the daily log stays quick. */
export function SleepDetails({ values, errors, set }: { values: HealthForm; errors: Record<string, string>; set: Set }) {
  const { colors } = useTheme()
  const [chosen, setOpen] = useState<boolean | null>(null)
  const chain = useFieldChain(SLEEP_NUMBER_FIELDS.map((f) => f.key))
  const filled = !!(values.refreshed || values.sleep_environment || values.sleep_disturbances.length || SLEEP_NUMBER_FIELDS.some((f) => values[f.key]))
  const hasError = !!errors.sleep_environment || SLEEP_NUMBER_FIELDS.some((f) => errors[f.key])
  const open = hasError || (chosen ?? filled)
  const toggle = (d: string) => set('sleep_disturbances', values.sleep_disturbances.includes(d) ? values.sleep_disturbances.filter((x) => x !== d) : [...values.sleep_disturbances, d].slice(0, 10))
  return (
    <View style={{ gap: 8 }}>
      <Rating label="Sleep quality" hint="1 very poor · 5 excellent" names={SLEEP_QUALITY_LABELS} value={values.sleep_quality} onChange={(v) => set('sleep_quality', v)} />
      <Button title={open ? 'Hide sleep details' : 'Add sleep details (optional)'} variant="ghost" onPress={() => setOpen(!open)} />
      {open ? (
        <View style={{ gap: 8 }}>
          <Rating label="Felt refreshed" hint="1 not at all · 5 fully" names={REFRESHED_LABELS} value={values.refreshed} onChange={(v) => set('refreshed', v)} />
          {SLEEP_NUMBER_FIELDS.map((f) => <Field key={f.key} {...chain(f.key)} label={f.label} value={values[f.key]} onChangeText={(t) => set(f.key, t)} error={errors[f.key]} keyboardType="number-pad" />)}
          <Text style={{ color: colors.foreground, fontWeight: '500' }}>What disturbed your sleep?</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {SLEEP_DISTURBANCES.map((d) => <Chip key={d} label={d} selected={values.sleep_disturbances.includes(d)} onPress={() => toggle(d)} />)}
          </View>
          <Field label="Sleep environment" value={values.sleep_environment} onChangeText={(t) => set('sleep_environment', t)} error={errors.sleep_environment} maxLength={200} />
        </View>
      ) : <Txt variant="small" muted>Time to fall asleep, awakenings, disturbances and more.</Txt>}
    </View>
  )
}
