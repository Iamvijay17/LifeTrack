import { useLayoutEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/** A change from elsewhere is no reason to forget what the person was told about their own typing. */
const STILL_TYPING = { keepErrors: true, keepIsSubmitted: true, keepSubmitCount: true, keepTouched: true }

/**
 * A form that edits ONE stored record (a day's journal entry, a day's health log) and stays in step with the database.
 *  - `recordKey` identifies which record is shown (e.g. the date). Changing it loads that record, replacing the form.
 *  - `version` changes when the stored record changes (e.g. `${id}|${updated_at}`), including from another device.
 *    The new values are applied to fields you have NOT touched; fields you are editing keep your text.
 *  - `valuesFor()` returns the form values for the stored record (read through a ref, so it is always current).
 * Saving: `await form.whileSaving(values, () => saveJournal(...))`. Once it is stored the saved values are the baseline, so the form is clean again; what
 * was typed meanwhile stays, unsaved, and a form that shows another record by then (another day) is left alone. The store shows a save before the server
 * has answered, and takes it back if it is refused: the form does not follow the record in that time, so a refused save takes nothing away.
 */
export function useRecordForm({ schema, recordKey, version, valuesFor }) {
  const [first] = useState(valuesFor)
  const form = useForm({ resolver: zodResolver(schema), defaultValues: first })
  const { getValues, reset, setValue } = form
  const latest = useRef(valuesFor)
  latest.current = valuesFor
  const shown = useRef(recordKey)
  const filled = useRef(first) // what the form was filled with: a field that says something else was typed in
  const running = useRef(false)
  const [ended, setEnded] = useState(0)

  /** `values` are what is stored now. The fields that still say what they said in `before` show them; the others were typed in and stay as they are. */
  const takeOver = (values, before, options) => {
    const now = getValues()
    for (const k of Object.keys({ ...now, ...values })) if (same(now[k], before[k])) setValue(k, values[k])
    reset(values, { ...options, keepValues: true })
    filled.current = values
  }

  // Before anything else can happen on the page (a layout effect): a key pressed, or Save, between a change on the screen and this would be undone by it.
  useLayoutEffect(() => {
    const switched = shown.current !== recordKey
    if (running.current && !switched) return
    shown.current = recordKey
    if (!switched) return takeOver(latest.current(), filled.current, STILL_TYPING)
    filled.current = latest.current()
    reset(filled.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- takeOver only uses refs and the form's own functions, which stay the same
  }, [recordKey, version, ended, reset])

  const whileSaving = async (values, send) => {
    const sent = getValues()
    running.current = true
    try {
      await send()
      if (shown.current === recordKey) takeOver(values, sent)
    } finally {
      running.current = false
      setEnded((n) => n + 1) // follow the record again
    }
  }

  return { ...form, whileSaving }
}
