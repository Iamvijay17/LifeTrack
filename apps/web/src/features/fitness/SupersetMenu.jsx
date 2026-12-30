import { useWatch } from 'react-hook-form'
import { Link2 } from 'lucide-react'
import { supersetChoices } from '@lifetrack/core/workoutSets'
import { buttonVariants } from '@/components/ui/button'
import { Menu } from '@/components/ui/menu'
import { cn } from '@/lib/utils'

/** "Superset": pick the exercise to do together with this one; picking one of a group joins the group. Not there while there is nothing to join. */
export function SupersetMenu({ control, index, onJoin }) {
  const choices = supersetChoices(useWatch({ control, name: 'exercises' }) ?? [], index)
  if (!choices.length) return null
  return (
    <div data-join>
      <Menu
        align="left"
        label={`Superset: join exercise ${index + 1} with…`}
        trigger={
          <span className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-muted-foreground')}>
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            Superset
          </span>
        }
        items={choices.map((c) => ({ label: c.label, onClick: () => onJoin(index, c.index) }))}
      />
    </div>
  )
}
