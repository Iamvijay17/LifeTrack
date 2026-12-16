import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Trash2 } from 'lucide-react'
import { CheckButton } from '@/components/shared/CheckButton'
import { Strike } from '@/components/shared/Strike'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { nextMilestonePosition } from '@/domain/goals'
import { fmtDay } from '@/lib/dates'
import { optionalDay } from '@/lib/validation'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import * as store from '@/hooks/store'
import { toggleMilestone } from '@/services/api'
import { cn } from '@/lib/utils'

const schema = z.object({
  title: z.string().trim().min(1, 'Name the milestone first.').max(160, 'Keep it under 160 characters'),
  due: optionalDay,
})

/** The milestones of one goal (`milestones`, already in order) with an inline "add" form. */
export function Milestones({ goal, milestones }) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { title: '', due: '' } })

  const [add, adding] = useAction(async (v) => {
    await store.insert('milestones', {
      goal_id: goal.id,
      title: v.title,
      due_date: v.due || null,
      position: nextMilestonePosition(milestones),
    })
    reset()
  })
  const [toggle] = useAction(toggleMilestone)
  const remove = useConfirmedDelete('milestones', 'Milestone deleted')
  const error = errors.title?.message ?? errors.due?.message

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <ul className="relative space-y-0.5 before:absolute before:bottom-4 before:left-[0.7rem] before:top-4 before:w-px before:bg-border">
        {milestones.map((m) => (
          <li key={m.id} className="relative flex items-center gap-2 rounded-md py-0.5 pr-1 text-sm transition-colors hover:bg-muted/40">
            <CheckButton
              done={m.done}
              onToggle={() => toggle(m)}
              label={`${m.done ? 'Mark not done' : 'Mark done'}: ${m.title}`}
              className="-ml-2.5 bg-card md:ml-[-0.2rem] md:h-6 md:w-6 [&>span]:md:h-[18px] [&>span]:md:w-[18px]"
            />
            <span className={cn('min-w-0 flex-1 truncate', m.done && 'text-muted-foreground')}>
              <Strike done={m.done}>{m.title}</Strike>
            </span>
            {m.due_date && <span className="text-xs text-muted-foreground">{fmtDay(m.due_date, 'd MMM')}</span>}
            <button
              type="button"
              onClick={() => remove(m.id, { title: 'Delete this milestone?', description: `"${m.title}" is removed from the goal.` })}
              aria-label={`Delete milestone ${m.title}`}
              className="lt-press text-muted-foreground transition-colors hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" noValidate onSubmit={handleSubmit(add)}>
        <Input aria-label="New milestone" placeholder="Add a milestone" maxLength={160} {...register('title')} />
        <Input aria-label="Milestone due date" type="date" className="w-36 shrink-0" {...register('due')} />
        <Button type="submit" variant="outline" loading={adding}>
          Add
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
