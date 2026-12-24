import { useState } from 'react'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/shared/Confirm'
import { Button } from '@/components/ui/button'
import { Checkbox, Input } from '@/components/ui/form'
import { addChecklistItem, newChecklist, removeChecklistItem, toggleChecklistItem } from '@/domain/jobs'
import { changeRow } from '@/hooks/saveOnNewest'
import { actionSucceeded } from '@/lib/interaction/feedback'
import { toAppError } from '@/services/errors'

/**
 * The list is saved whole (small list, so no per-item rows). Every tap counts: each change is made on the list as the server has it once the change before
 * it is saved, so quick taps all stay, and so does what another device added or ticked. A change resolves to whether it was saved.
 */
export function usePrepChecklist(app) {
  const change = async (edit) => {
    try {
      await changeRow('job_applications', app.id, (row) => ({ prep_checklist: edit(row?.prep_checklist ?? []) }))
      actionSucceeded()
      return true
    } catch (e) {
      toast.error(toAppError(e).message)
      return false
    }
  }
  return {
    list: app.prep_checklist ?? [],
    // New items are made here, once: an edit runs for the screen and again on the server's list, and both must have the same ids.
    applyTemplate: () => {
      const items = newChecklist()
      return change((l) => [...l, ...items.filter((i) => !l.some((x) => x.text === i.text))])
    },
    toggle: (id, done) => change((l) => toggleChecklistItem(l, id, done)),
    remove: (id) => change((l) => removeChecklistItem(l, id)),
    add: (text) => {
      const items = addChecklistItem([], text)
      return change((l) => [...l, ...items])
    },
  }
}

export function PrepChecklist({ checklist }) {
  const [text, setText] = useState('')
  const { list, toggle, remove, add } = checklist
  const confirm = useConfirm()
  const ask = async (i) => {
    const sure = await confirm({
      title: 'Remove this item?',
      description: `"${i.text}" leaves the preparation list.`,
      confirmLabel: 'Remove',
    })
    if (sure) remove(i.id)
  }
  return (
    <>
      <ul className="space-y-1">
        {list.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-2">
            <Checkbox
              checked={i.done}
              label={<span className={i.done ? 'text-muted-foreground line-through' : ''}>{i.text}</span>}
              onChange={(v) => toggle(i.id, v)}
            />
            <button aria-label={`Remove ${i.text}`} className="text-muted-foreground hover:text-danger" onClick={() => ask(i)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!text.trim()) return
          setText('')
          if (!(await add(text))) setText((now) => now || text) // not saved: the text is back, unless the next one is already being typed
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a prep item" aria-label="New prep item" />
        <Button type="submit" variant="outline">
          Add
        </Button>
      </form>
    </>
  )
}
