import { useEffect, useId, useState } from 'react'
import { AnimatePresence, duration, ease, m } from '@/components/motion/primitives'
import { cn } from '@/lib/utils'
import { bannerActions, useBannerState } from './state'

const SIDE = { top: 'bottom-full mb-2', bottom: 'top-full mt-2' }

/**
 * A one-time hint attached to a control: it appears after a short pause, says one useful thing, and is gone for good once the person taps "Got it"
 * (remembered on their account, so it does not come back on another device). Switched off for everyone who turned tips off in their preferences.
 * The hint is part of the page for assistive technology (`aria-describedby` on the wrapper's first control is the caller's choice; the hint itself is a
 * labelled note), and never takes focus.
 */
export function ContextualTooltip({ id, text, children, side = 'top', delayMs = 700, className, enabled = true }) {
  const state = useBannerState()
  const noteId = useId()
  const wanted = enabled && state.prefs.tips !== false && state.tips[`tip:${id}`] == null
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!wanted) return setShow(false)
    const t = setTimeout(() => setShow(true), delayMs)
    return () => clearTimeout(t)
  }, [wanted, delayMs])
  return (
    <span className={cn('relative inline-flex', className)}>
      {children}
      <AnimatePresence>
        {show && wanted && (
          <m.span
            role="note"
            id={noteId}
            initial={{ opacity: 0, y: side === 'top' ? 4 : -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: duration.fast } }}
            transition={{ duration: duration.base, ease: ease.out }}
            className={cn(
              'absolute right-0 z-30 flex w-64 items-start gap-2 rounded-lg border border-border bg-card p-2.5 text-left text-xs leading-5 shadow-overlay',
              SIDE[side],
            )}
          >
            <span className="min-w-0 flex-1 text-foreground/90">{text}</span>
            <button
              type="button"
              onClick={() => bannerActions.tip(`tip:${id}`)}
              className="shrink-0 rounded px-1.5 py-0.5 font-semibold text-mod-text hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod"
            >
              Got it
            </button>
          </m.span>
        )}
      </AnimatePresence>
    </span>
  )
}
