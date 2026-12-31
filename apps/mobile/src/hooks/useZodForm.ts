import { useCallback, useState } from 'react'
import type { z } from 'zod'
import { formBaseline, sameValue } from '@lifetrack/core/formChanges'
import type { FormEdit } from '../data/apiTypes'

/**
 * Minimal form state for a Zod schema: string-friendly values, per-field errors, validate() → parsed output or null. `R` is the row being edited, for forms
 * whose saved columns depend on it.
 */
export function useZodForm<S extends z.ZodType<object, object>, R extends { id: string } = { id: string }>(schema: S, initial: z.input<S>) {
  const [values, setValues] = useState<z.input<S>>(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [refused, setRefused] = useState(0)
  const set = useCallback(<K extends keyof z.input<S>>(key: K, value: z.input<S>[K]) => {
    setValues((v: z.input<S>) => ({ ...(v as object), [key]: value } as z.input<S>))
    setErrors((e) => { if (!(key as string in e)) return e; const { [key as string]: _drop, ...rest } = e; return rest })
  }, [])
  // What the form was filled from: an edit is compared with this, never with the row as the list has it now.
  const [filled, setFilled] = useState<{ row: R | null; values: z.input<S> }>({ row: null, values: initial })
  /** Fill the form. `row` = the row being edited (leave it out for a new one). */
  const reset = useCallback((next: z.input<S>, row: R | null = null) => { setValues(next); setErrors({}); setFilled({ row, values: next }) }, [])
  /** For `api.saveEdit(table, edit(toRow), toRow(v))`, which sends only what was changed. `toRow(values, row)` builds the stored columns from validated values. */
  const edit = useCallback((toRow: (v: z.output<S>, row: R | null) => object = (v) => v): FormEdit<R> => ({ row: filled.row, before: formBaseline(filled.row ?? {}, () => toRow(schema.parse(filled.values), filled.row)) }), [schema, filled])
  // `over`: validate these values instead of the current ones (e.g. without fields the form hides), still reporting errors by field.
  const validate = useCallback((over?: z.input<S>): z.output<S> | null => {
    const r = schema.safeParse(over ?? values)
    if (r.success) { setErrors({}); return r.data }
    const out: Record<string, string> = {}
    for (const i of r.error.issues) { const k = String(i.path[0] ?? '_'); if (!(k in out)) out[k] = i.message }
    setErrors(out); setRefused((n) => n + 1)
    return null
  }, [schema, values])
  /** For its Sheet: whether there is input that closing it would lose, and how many saves were refused because of a field. */
  const guard = { unsaved: Object.keys(values).some((k) => !sameValue(values[k as keyof typeof values], filled.values[k as keyof typeof values])), refused }
  return { values, errors, set, reset, validate, edit, guard }
}
