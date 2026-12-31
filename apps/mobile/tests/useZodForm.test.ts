import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// The hook's logic without a renderer: useState keeps its values in `cells` (one per call, in call order, like React), useCallback returns the
// function. `render()` calls the hook again, as a re-render would, so values set through the setters are what the next render sees.
const cells: unknown[] = []
let cursor = 0
vi.mock('react', () => ({
  useState: (init: unknown) => {
    const i = cursor++
    if (!(i in cells)) cells[i] = init
    return [cells[i], (next: unknown) => { cells[i] = typeof next === 'function' ? (next as (v: unknown) => unknown)(cells[i]) : next }]
  },
  useCallback: (fn: unknown) => fn,
}))
const { useZodForm } = await import('../src/hooks/useZodForm')

const schema = z.object({ name: z.string().min(1, 'Name it'), kind: z.enum(['a', 'b']), items: z.array(z.string().min(1, 'Item')) })
type In = z.input<typeof schema>
type Row = { id: string; at: string }
const start: In = { name: '', kind: 'a', items: [''] }
// eslint-disable-next-line react-hooks/rules-of-hooks -- React itself is replaced above
const render = () => { cursor = 0; return useZodForm<typeof schema, Row>(schema, start) }

beforeEach(() => { cells.length = 0 })

describe('useZodForm (mobile forms)', () => {
  it('reports the first error per field, and set() clears that field\'s error', () => {
    expect(render().validate()).toBeNull()
    expect(render().errors).toEqual({ name: 'Name it', items: 'Item' })
    render().set('name', 'Run')
    expect(render().errors).toEqual({ items: 'Item' })
    render().set('kind', 'b') // a field without an error leaves the errors as they are
    expect(render().errors).toEqual({ items: 'Item' })
  })
  it('its guard tells whether something was entered, and counts the refused saves', () => {
    expect(render().guard).toEqual({ unsaved: false, refused: 0 })
    render().set('kind', 'b')
    expect(render().guard.unsaved).toBe(true)
    render().validate()
    render().validate()
    expect(render().guard.refused).toBe(2)
    render().set('kind', 'a') // as it was
    expect(render().guard.unsaved).toBe(false)
    render().set('items', ['x'])
    render().reset({ name: 'Run', kind: 'a', items: ['x'] })
    expect(render().guard.unsaved).toBe(false)
  })
  it('validates other values when asked (a hidden part of the form left out), without changing what is shown', () => {
    render().set('name', 'Run')
    const f = render()
    expect(f.validate({ ...f.values, items: [] })).toEqual({ name: 'Run', kind: 'a', items: [] })
    expect(render().errors).toEqual({})
    expect(render().values.items).toEqual(['']) // the form still holds what was typed
  })
  it('reset() replaces the values and clears the errors; a valid form returns the parsed output', () => {
    render().validate()
    render().reset({ name: 'Swim', kind: 'b', items: ['x'] })
    const f = render()
    expect(f.errors).toEqual({})
    expect(f.validate()).toEqual({ name: 'Swim', kind: 'b', items: ['x'] })
  })
})

describe('edit(): what a save is compared with', () => {
  const row = { id: '1', name: 'Run', kind: 'a', items: ['x'], at: '09:00:00' }
  it('is the row the form was filled from, written the way the form writes it, whatever was typed since', () => {
    render().reset({ name: 'Run', kind: 'a', items: ['x'] }, row)
    render().set('name', 'Walk')
    expect(render().edit()).toEqual({ row, before: row })
    expect(render().edit((v, from) => ({ ...v, at: from!.at.slice(0, 5) })).before).toEqual({ ...row, at: '09:00' })
  })
  it('is the stored row itself when the form would refuse it', () => {
    render().reset({ name: '', kind: 'a', items: ['x'] }, row)
    expect(render().edit(() => ({ at: '09:00' })).before).toEqual(row)
  })
})
