import { useState } from 'react'
import { Archive, ArchiveRestore, Pencil, Trash2 } from 'lucide-react'
import { Dialog } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/misc'
import { Button } from '@/components/ui/button'
import { Checkbox, Field, Input } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useConfirm } from '@/components/shared/Confirm'
import { archiveCategory, deleteCategory, saveCategory } from '@/services/timeAuditApi'
import { BUILTIN_CATEGORIES, CUSTOM_COLORS } from '@lifetrack/core/timeAudit'
import { plural } from '@/lib/format'

const BLANK = { name: '', color: CUSTOM_COLORS[0], productive: false }

/** Your own categories. The built-in ones are fixed (their productive flags cannot be changed) and listed so it is clear what exists. */
export function CategoriesDialog({ open, onOpenChange, categories, usage }) {
  const confirm = useConfirm()
  const [editing, setEditing] = useState(null) // a category row, or 'new'
  const [form, setForm] = useState(BLANK)
  const start = (c) => {
    setEditing(c ?? 'new')
    setForm(c ? { name: c.name, color: c.color, productive: c.productive } : BLANK)
  }
  const [save, saving] = useAction(
    async () => {
      await saveCategory(editing === 'new' ? null : editing, form)
      setEditing(null)
    },
    { success: 'Category saved' },
  )
  const [archive] = useAction((c) => archiveCategory(c, !c.archived))
  const [del] = useAction((c) => deleteCategory(c), { success: 'Category deleted' })
  const remove = async (c) => {
    if (
      await confirm({
        title: `Delete "${c.name}"?`,
        description: 'This cannot be undone. A category that has entries cannot be deleted; archive it instead.',
      })
    )
      await del(c)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setEditing(null)
        onOpenChange(o)
      }}
      title="Categories"
      description="Add your own, or archive ones you no longer use. Old entries keep their colour."
      className="md:max-w-xl"
    >
      <div className="max-h-[60dvh] space-y-5 overflow-y-auto p-1">
        <section aria-label="Your categories" className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Yours</h3>
            {!editing && (
              <Button size="sm" variant="outline" onClick={() => start(null)}>
                New category
              </Button>
            )}
          </div>
          {categories.length === 0 && !editing && <p className="text-sm text-muted-foreground">You have not added any yet.</p>}
          <ul className="space-y-1.5">
            {categories.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: c.color }} />
                <span className="font-medium">{c.name}</span>
                {c.productive && <Badge tone="primary">Productive</Badge>}
                {c.archived && <Badge>Archived</Badge>}
                <span className="text-xs text-muted-foreground">{plural(usage.get(c.id) ?? 0, 'entry')}</span>
                <span className="ml-auto flex gap-1">
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => start(c)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${c.archived ? 'Restore' : 'Archive'} ${c.name}`}
                    onClick={() => archive(c)}
                  >
                    {c.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} onClick={() => remove(c)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {editing && (
            <form
              className="space-y-3 rounded-lg border border-border bg-muted/30 p-3"
              onSubmit={(e) => {
                e.preventDefault()
                save()
              }}
            >
              <Field label="Name">
                <Input value={form.name} maxLength={40} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
              </Field>
              <fieldset className="space-y-1.5">
                <legend className="text-[13px] font-medium">Colour</legend>
                <div className="flex flex-wrap gap-2">
                  {CUSTOM_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Colour ${c}`}
                      aria-pressed={form.color === c}
                      onClick={() => setForm({ ...form, color: c })}
                      className="h-7 w-7 rounded-full ring-offset-2 ring-offset-card aria-pressed:ring-2 aria-pressed:ring-foreground"
                      style={{ background: c }}
                    />
                  ))}
                </div>
              </fieldset>
              <Checkbox checked={form.productive} onChange={(v) => setForm({ ...form, productive: v })} label="Counts as productive time" />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  Save category
                </Button>
              </div>
            </form>
          )}
        </section>
        <section aria-label="Built-in categories" className="space-y-2">
          <h3 className="text-sm font-semibold">Built in</h3>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {BUILTIN_CATEGORIES.map((c) => (
              <li key={c.key} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
                <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: c.color }} />
                {c.label}
                <span className="ml-auto text-xs text-muted-foreground">
                  {c.rest ? 'Rest' : c.productive ? 'Productive' : 'Not counted'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  )
}
