import { cn } from '@/lib/utils'

/** A 1-5 rating. Pressing the chosen number again clears it: every rating is optional. */
export function RatingButtons({ label, hint, value, onChange, names }) {
  return (
    <div className="space-y-1.5">
      <p className="flex justify-between gap-2 text-[13px] font-medium text-foreground/90">
        {label}
        <span className="text-xs font-normal text-muted-foreground">{names && value ? names[Number(value) - 1] : hint}</span>
      </p>
      <div role="group" aria-label={label} className="flex gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === String(n)}
            aria-label={`${label.replace(/ level$/, '')} ${n} of 5${names ? `: ${names[n - 1]}` : ''}`}
            title={names?.[n - 1]}
            onClick={() => onChange(value === String(n) ? '' : String(n))}
            className={cn(
              'lt-press h-11 flex-1 rounded-md border text-sm font-medium tabular-nums transition-colors duration-150 md:h-9',
              value === String(n)
                ? 'border-mod bg-mod/10 text-mod-text dark:bg-mod/15'
                : 'border-border text-muted-foreground hover:bg-muted/60',
            )}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
