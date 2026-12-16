// GENERATED from packages/utils/src/sleepDetails.ts by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// The optional sleep quality fields of a daily health log (migration 0033): labels and the form <-> record conversion, shared by web and mobile.

export const SLEEP_QUALITY_LABELS = ['Very poor', 'Poor', 'Average', 'Good', 'Excellent'] as const
export const REFRESHED_LABELS = ['Not at all', 'A little', 'Somewhat', 'Mostly', 'Fully'] as const
export const SLEEP_DISTURBANCES = ['Noise', 'Light', 'Temperature', 'Screen use', 'Caffeine', 'Late meal', 'Stress', 'Pain', 'Child or pet', 'Other'] as const

export const sleepQualityLabel = (n: number | null | undefined): string | null => (n ? (SLEEP_QUALITY_LABELS[n - 1] ?? null) : null)

/** Whole-number fields typed as text, with their limits (the same as the database checks). */
export const SLEEP_NUMBER_FIELDS = [
  { key: 'sleep_latency_minutes', label: 'Time to fall asleep (min)', min: 0, max: 600 },
  { key: 'awakenings', label: 'Times woken', min: 0, max: 50 },
  { key: 'awake_minutes', label: 'Time awake in the night (min)', min: 0, max: 1440 },
] as const

export interface SleepDetailsForm {
  sleep_quality: string
  refreshed: string
  sleep_latency_minutes: string
  awakenings: string
  awake_minutes: string
  sleep_disturbances: string[]
  sleep_environment: string
}
type Stored = Record<string, unknown> | null | undefined

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v))

export const sleepDetailsToForm = (h?: Stored): SleepDetailsForm => ({
  sleep_quality: text(h?.sleep_quality),
  refreshed: text(h?.refreshed),
  sleep_latency_minutes: text(h?.sleep_latency_minutes),
  awakenings: text(h?.awakenings),
  awake_minutes: text(h?.awake_minutes),
  sleep_disturbances: Array.isArray(h?.sleep_disturbances) ? [...(h.sleep_disturbances as string[])] : [],
  sleep_environment: text(h?.sleep_environment),
})

/**
 * Form values -> columns. A field is sent only when it has a value, or when the stored record already carries it (so it can be cleared). That way a
 * database without migration 0033 keeps saving daily logs as long as none of these fields is used.
 */
export function sleepDetailsToPayload(v: Partial<SleepDetailsForm>, stored?: Stored): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const has = (key: string) => !!stored && key in stored
  for (const key of ['sleep_quality', 'refreshed', 'sleep_latency_minutes', 'awakenings', 'awake_minutes'] as const) {
    const raw = v[key] ?? ''
    if (raw !== '') out[key] = Number(raw)
    else if (has(key)) out[key] = null
  }
  const disturbances = v.sleep_disturbances ?? []
  if (disturbances.length || has('sleep_disturbances')) out.sleep_disturbances = disturbances
  const environment = (v.sleep_environment ?? '').trim()
  if (environment || has('sleep_environment')) out.sleep_environment = environment
  return out
}

/**
 * The daily form's `sleep_minutes` column. Left out (so the stored value stays) when the two times are as stored and a duration is already there: a quick
 * answer from a notification stores only the duration, and may differ from the times. Changing or clearing the times sends the new duration.
 */
export function sleepMinutesPatch(v: { bedtime: string; wake_time: string }, stored: Stored, computed: number | null): { sleep_minutes?: number | null } {
  const same = (key: 'bedtime' | 'wake_time') => String(stored?.[key] ?? '').slice(0, 5) === v[key]
  return stored?.sleep_minutes != null && same('bedtime') && same('wake_time') ? {} : { sleep_minutes: computed }
}
