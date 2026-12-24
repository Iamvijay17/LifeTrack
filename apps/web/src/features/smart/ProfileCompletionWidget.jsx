import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/misc'
import { Collapse, ProgressRing } from '@/components/motion/primitives'
import { useOnboarding } from '@/hooks/useOnboarding'
import { cn } from '@/lib/utils'
import { SetupChecklist } from './SetupChecklist'
import { openSmartModal } from './state'
import { useSetup } from './useSetup'

/**
 * How complete the setup is, with the next step one tap away and the whole checklist a tap below. It disappears once everything is in. Shown on the
 * overview and in Settings; unlike a banner it is always there while something is open, so skipping a banner never hides the way back.
 */
export function ProfileCompletionWidget({ className }) {
  const { completion, ready } = useSetup()
  const onboarding = useOnboarding()
  const [open, setOpen] = useState(false)
  if (onboarding.status === 'in_progress') return null // the guided setup is asking the same questions right now
  if (!ready)
    return (
      <Card className={cn('flex items-center gap-4 p-[var(--pad)]', className)} aria-busy="true" aria-label="Loading setup progress">
        <Skeleton className="h-14 w-14 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
      </Card>
    )
  if (completion.complete) return null
  const next = completion.open[0]
  const left = completion.total - completion.doneCount
  return (
    <Card className={cn('p-[var(--pad)]', className)} data-testid="profile-completion">
      <div className="flex flex-wrap items-center gap-4">
        <ProgressRing value={completion.percent} size={56} stroke={6} label={`${completion.percent}% of setup complete`}>
          <span className="text-[13px] font-semibold tabular-nums">{completion.percent}%</span>
        </ProgressRing>
        <div className="min-w-[11rem] flex-1">
          <h2 className="text-sm font-semibold tracking-tight">Finish setting up LifeTrack</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {next
              ? `${left} ${left === 1 ? 'detail' : 'details'} left. Next: ${next.label.toLowerCase()}.`
              : `${left} skipped ${left === 1 ? 'detail' : 'details'}. Add them any time.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {next && (
            <Button size="sm" onClick={() => openSmartModal({ modal: 'missing-info', section: next.key })}>
              Continue
            </Button>
          )}
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Checklist <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
          </Button>
        </div>
      </div>
      <Collapse open={open}>
        <div className="pt-4">
          <SetupChecklist />
        </div>
      </Collapse>
    </Card>
  )
}
