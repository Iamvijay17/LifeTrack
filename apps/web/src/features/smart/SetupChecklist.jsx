import { Check, CircleDashed, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress, Skeleton } from '@/components/ui/misc'
import { cn } from '@/lib/utils'
import { skipKey } from '@lifetrack/core/setupCompletion'
import { BannerIcon } from './visuals'
import { bannerActions, openSmartModal } from './state'
import { useSetup } from './useSetup'

/**
 * Every area of setup in one list: done, still to do (with what exactly is missing) or skipped. Each open row has an "Add" button that opens the form for
 * just that area; a skipped row can be turned back on ("Ask me again") so its banner returns. The only place a skipped detail can be picked up again.
 */
export function SetupChecklist({ className }) {
  const { completion, ready } = useSetup()
  if (!ready)
    return (
      <div className={cn('space-y-2', className)} aria-busy="true" aria-label="Loading setup checklist">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    )
  return (
    <div className={className}>
      <div className="mb-3 flex items-center gap-3">
        <Progress value={completion.percent} className="flex-1" label={`Setup ${completion.percent}% complete`} />
        <span className="text-xs font-medium tabular-nums text-muted-foreground">{completion.percent}%</span>
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Setup steps">
        {completion.sections.map((s) => {
          const skipped = !s.complete && !s.ask.length
          return (
            <li
              key={s.key}
              data-testid={`setup-${s.key}`}
              data-state={s.complete ? 'done' : skipped ? 'skipped' : 'open'}
              className="flex items-center gap-3 px-3 py-2.5"
            >
              <span
                className={cn(
                  'grid h-8 w-8 shrink-0 place-items-center rounded-lg',
                  s.complete ? 'bg-success/15 text-success' : skipped ? 'bg-muted text-muted-foreground' : 'bg-mod/15 text-mod-text',
                )}
              >
                {s.complete ? (
                  <Check className="h-4 w-4" aria-hidden />
                ) : skipped ? (
                  <EyeOff className="h-4 w-4" aria-hidden />
                ) : (
                  <BannerIcon name={s.icon} className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium">{s.label}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {s.complete
                    ? 'Done'
                    : skipped
                      ? 'You chose to skip this'
                      : `Missing: ${s.ask.map((f) => f.label.replace(/ \(.*\)$/, '').toLowerCase()).join(', ')}`}
                </p>
              </div>
              {!s.complete && (
                <div className="flex shrink-0 items-center gap-1">
                  {skipped && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        bannerActions.skip(
                          s.fields.map((f) => skipKey(s.key, f.key)),
                          false,
                        )
                      }
                    >
                      Ask me again
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => openSmartModal({ modal: 'missing-info', section: s.key })}>
                    <CircleDashed className="h-3.5 w-3.5" aria-hidden /> Add
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
