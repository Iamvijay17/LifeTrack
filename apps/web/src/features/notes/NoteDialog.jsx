import { useEffect, useState } from 'react'
import { z } from 'zod'
import { FormDialog } from '@/components/shared/FormDialog'
import { Field, Input, Select, Textarea, Checkbox } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { Markdown } from '@/lib/markdown'
import { useAction } from '@/hooks/useAction'
import { useDialogForm } from '@/hooks/useDialogForm'
import { saveEdit } from '@/services/api'
import { NOTE_CATEGORIES, parseTags } from '@/domain/notes'
import * as store from '@/hooks/store'

const schema = z
  .object({
    title: z.string().trim().max(160, 'Keep the title under 160 characters'),
    body: z.string().max(20000, 'Notes can be up to 20,000 characters'),
    category: z.string().trim().min(1, 'Pick a category').max(40),
    tags: z.string().max(200),
    pinned: z.boolean(),
    goal_id: z.string(),
    task_id: z.string(),
  })
  .refine((v) => v.title || v.body.trim(), { path: ['body'], message: 'Write a title or some content' })

const toRow = (v) => ({
  title: v.title.trim(),
  body: v.body,
  category: v.category.trim(),
  tags: parseTags(v.tags),
  pinned: v.pinned,
  goal_id: v.goal_id || null,
  task_id: v.task_id || null,
})

export function NoteDialog({ open, onOpenChange, note, goals = [], tasks = [], categories = [] }) {
  const blank = { title: '', body: '', category: 'General', tags: '', pinned: false, goal_id: '', task_id: '' }
  const fromNote = (n) => ({
    title: n.title,
    body: n.body,
    category: n.category,
    tags: (n.tags ?? []).join(', '),
    pinned: n.pinned,
    goal_id: n.goal_id ?? '',
    task_id: n.task_id ?? '',
  })
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    edit,
    formState: { errors },
  } = useDialogForm({ open, schema, record: note, recordKey: note?.id, valuesFor: () => (note ? fromNote(note) : blank) })
  const [preview, setPreview] = useState('write')
  useEffect(() => {
    if (open) setPreview('write')
  }, [open, note?.id])
  const [save, pending] = useAction(
    async (v) => {
      if (note) await saveEdit('notes', edit(toRow), toRow(v))
      else await store.insert('notes', toRow(v))
      onOpenChange(false)
    },
    { success: note ? 'Note updated' : 'Note saved' },
  )
  const cats = [...new Set([...NOTE_CATEGORIES, ...categories, watch('category')])].filter(Boolean)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={note ? 'Edit note' : 'New note'}
      pending={pending}
      onSubmit={handleSubmit(save)}
      submitLabel={note ? 'Save changes' : 'Save note'}
      className="md:max-w-2xl"
    >
      <Field label="Title" error={errors.title?.message}>
        <Input autoFocus placeholder="Untitled" {...register('title')} />
      </Field>
      <div className="space-y-1.5">
        <div className="flex justify-end">
          <Segmented
            value={preview}
            onChange={setPreview}
            options={[
              { value: 'write', label: 'Write' },
              { value: 'preview', label: 'Preview' },
            ]}
          />
        </div>
        {preview === 'write' ? (
          <Field label="Content (Markdown)" error={errors.body?.message}>
            <Textarea
              rows={10}
              className="font-mono text-[13px]"
              placeholder={'# Heading\n- bullet\n- [ ] checklist item\n**bold**, *italic*, `code`, [link](https://…)'}
              {...register('body')}
            />
          </Field>
        ) : (
          <div className="min-h-48 rounded-md border border-border p-3">
            <Markdown source={watch('body')} />
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Select {...register('category')}>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tags" hint="Comma separated">
          <Input placeholder="react, interview" {...register('tags')} />
        </Field>
        <Field label="Attach to goal">
          <Select {...register('goal_id')}>
            <option value="">None</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Attach to task">
          <Select {...register('task_id')}>
            <option value="">None</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Checkbox checked={watch('pinned')} onChange={(v) => setValue('pinned', v)} label="Pin to top" />
    </FormDialog>
  )
}
