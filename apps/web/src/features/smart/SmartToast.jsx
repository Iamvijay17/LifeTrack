import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'

const TONES = {
  info: { icon: Info, cls: 'text-mod-text bg-mod/15' },
  success: { icon: CheckCircle2, cls: 'text-success bg-success/15' },
  warning: { icon: AlertTriangle, cls: 'text-warning bg-warning/15' },
  danger: { icon: AlertTriangle, cls: 'text-danger bg-danger/15' },
}

/** The look of a smart toast: an icon tile, a title, an optional line and an optional button. Drawn by `showSmartToast`; usable on its own in tests. */
export function SmartToast({ tone = 'info', title, description, action, onDismiss }) {
  const { icon: Icon, cls } = TONES[tone] ?? TONES.info
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className="flex w-[22rem] max-w-[calc(100vw-2rem)] items-start gap-3 rounded-xl border border-border bg-card p-3 shadow-overlay"
    >
      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', cls)}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-5">{title}</p>
        {description && <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p>}
        {action && (
          <button
            type="button"
            onClick={() => {
              action.onClick?.()
              onDismiss?.()
            }}
            className="mt-1.5 rounded text-xs font-semibold text-mod-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod"
          >
            {action.label}
          </button>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
    </div>
  )
}

const shownAt = new Map()
/**
 * Show a smart toast. The same `id` is not shown again within `dedupeMs` (so a retry loop or two devices' echoes cannot stack identical toasts), and
 * a toast with an id replaces the one already on screen with that id. Returns false when it was suppressed.
 */
export function showSmartToast({ id, tone = 'info', title, description, action, duration = 5000, dedupeMs = 4000, now = Date.now() }) {
  const key = id ?? `${tone}:${title}`
  const last = shownAt.get(key)
  if (last != null && now - last < dedupeMs) return false
  shownAt.set(key, now)
  toast.custom(
    (tid) => <SmartToast tone={tone} title={title} description={description} action={action} onDismiss={() => toast.dismiss(tid)} />,
    { id: key, duration },
  )
  return true
}
/** For tests: forget what was shown. */
export const resetSmartToasts = () => shownAt.clear()
