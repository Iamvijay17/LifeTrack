import { useWatch } from 'react-hook-form'
import { Link2 } from 'lucide-react'
import { supersetBlocks, supersetChoices } from '@lifetrack/core/workoutSets'
import { Button, buttonVariants } from '@/components/ui/button'
import { Menu } from '@/components/ui/menu'
import { cn } from '@/lib/utils'

/**
 * A list of exercises with every superset in a marked group. `children(exercise, index, superset)` draws one exercise and gives it a key.
 * `onSplit(index)`, in a form, adds the button that takes the group apart.
 */
export function SupersetBlocks({ exercises, onSplit, children }) {
  return supersetBlocks(exercises).map(({ superset, items }) => {
    const drawn = items.map(({ exercise, index }) => children(exercise, index, superset))
    if (!superset) return drawn[0]
    return (
      <div
        key={`superset-${drawn[0].key}`}
        role="group"
        aria-label="Superset"
        data-superset
        className={onSplit ? 'space-y-2 rounded-lg border border-mod/40 bg-mod/5 p-2' : 'space-y-1 border-l-2 border-mod/50 pl-2.5'}
      >
        <div className="flex items-center justify-between">
          <p className={cn('text-xs font-semibold text-mod-text', onSplit && 'pl-1')}>Superset</p>
          {onSplit && (
            <Button variant="ghost" size="sm" data-split onClick={() => onSplit(items[0].index)}>
              Split
            </Button>
          )}
        </div>
        {drawn}
      </div>
    )
  })
}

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
