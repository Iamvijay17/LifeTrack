import { useEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'

/**
 * A form that edits ONE stored record (a day's journal entry, a day's health log) and stays in step with the database.
 *  - `recordKey` identifies which record is shown (e.g. the date). Changing it loads that record, replacing the form.
 *  - `version` changes when the stored record changes (e.g. `${id}|${updated_at}`), including from another device.
 *    The new values are applied to fields you have NOT touched; fields you are editing keep your text.
 *  - `valuesFor()` returns the form values for the stored record (read through a ref, so it is always current).
 * Saving: `const saved = form.startSave()` before the request, `saved(values)` once it is stored. The saved values become the baseline, so the form is
 * clean again; what was typed meanwhile stays, unsaved, and a form that shows another record by then (another day) is left alone.
 */
export function useRecordForm({ schema, recordKey, version, valuesFor }) {
  const form = useForm({ resolver: zodResolver(schema), defaultValues: valuesFor() })
  const { reset } = form
  const isDirty = form.formState.isDirty
  const latest = useRef(valuesFor)
  latest.current = valuesFor
  const dirty = useRef(false)
  dirty.current = isDirty
  const shown = useRef(recordKey)

  useEffect(() => {
    const switched = shown.current !== recordKey
    shown.current = recordKey
    if (switched || !dirty.current) reset(latest.current())
    else reset(latest.current(), { keepDirtyValues: true })
  }, [recordKey, version, reset])

  const startSave = () => {
    const sent = form.getValues()
    return (values) => {
      if (shown.current !== recordKey) return
      const now = form.getValues()
      reset(values)
      for (const k of Object.keys(now))
        if (JSON.stringify(now[k]) !== JSON.stringify(sent[k])) form.setValue(k, now[k], { shouldDirty: true })
    }
  }

  return { ...form, startSave }
}
