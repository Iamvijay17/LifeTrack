import { Timer } from 'lucide-react'
import { REST_PRESETS, REST_STEP_SECONDS, restClock } from '@lifetrack/core/restTimer'
import { Button } from '@/components/ui/button'
import { Progress, Segmented } from '@/components/ui/misc'
import { restTimer, useRestTimer } from './useRestTimer'

const LENGTHS = REST_PRESETS.map((s) => ({ value: s, label: restClock(s) }))

/**
 * Rest between sets, inside the workout form. It never touches the form's values, so sets can be typed and saved while it runs.
 * Only the end is announced to screen readers; the clock can be read at any time but does not speak every second.
 */
export function RestTimer() {
  const { length, rest, done, left } = useRestTimer()
  return (
    <section
      aria-label="Rest timer"
      className="sticky -top-4 z-10 flex min-h-12 items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5"
    >
      <Timer className="hidden h-4 w-4 shrink-0 text-mod-text sm:block" aria-hidden />
      <div className="min-w-0 flex-1">
        {rest ? (
          <div className="flex items-center gap-3">
            <span role="timer" aria-label="Rest time left" className="text-xl font-semibold tabular-nums tracking-tight">
              {restClock(left)}
            </span>
            <div aria-hidden className="flex-1">
              <Progress value={(left / rest.seconds) * 100} />
            </div>
          </div>
        ) : (
          !done && <Segmented aria-label="Rest length" value={length} onChange={restTimer.pick} options={LENGTHS} />
        )}
        <p role="status" className={done ? 'text-sm font-medium' : 'sr-only'}>
          {done ? 'Rest over. Ready for your next set.' : ''}
        </p>
      </div>
      {(rest || done) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          aria-label={`Add ${REST_STEP_SECONDS} seconds of rest`}
          onClick={restTimer.add}
        >
          +{REST_STEP_SECONDS} s
        </Button>
      )}
      {/* One button, not two: focus stays on it when the rest starts or ends. */}
      <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={rest ? restTimer.skip : restTimer.start}>
        {rest ? 'Skip rest' : 'Start rest'}
      </Button>
    </section>
  )
}
