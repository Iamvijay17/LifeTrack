import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { PAGE_OPENS_MS, slotOpen } from '@lifetrack/core/banners'
import { AnimatePresence, duration, ease, m, motionOff } from '@/components/motion/primitives'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useBannerActions } from './actions'
import { bannerActions, bannerStore, useBannerFeed } from './state'
import { BannerIcon, Illustration, TONE } from './visuals'

/**
 * One banner: a card with an icon (or small picture), a title and a line, up to two buttons and a close button. The icon's colour follows the severity;
 * nothing here knows where the banner came from. The close button only exists when the banner may be dismissed. A critical notice is announced to screen readers at once;
 * everything else politely.
 */
export function BannerCard({ banner, onAction, onDismiss, className }) {
  const tone = TONE[banner.severity] ?? TONE.info
  return (
    <div
      role={banner.severity === 'critical' ? 'alert' : 'status'}
      data-testid="banner"
      data-banner-key={banner.key}
      data-kind={banner.kind}
      data-severity={banner.severity}
      className={cn('flex items-start gap-3 rounded-xl border bg-card px-3 py-2.5 shadow-card md:items-center', tone.box, className)}
    >
      {banner.illustration ? (
        <Illustration
          name={banner.illustration}
          className={cn(
            'hidden h-11 w-11 shrink-0 sm:block',
            tone.tile.split(' ').find((c) => c.startsWith('text-')),
          )}
        />
      ) : null}
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-lg', tone.tile, banner.illustration && 'sm:hidden')}>
        <BannerIcon name={banner.icon} className="h-[18px] w-[18px]" />
      </span>
      <div className="min-w-0 flex-1 md:flex md:items-center md:gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-5">{banner.title}</p>
          {banner.body && <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{banner.body}</p>}
        </div>
        {(banner.primary || banner.secondary) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 md:mt-0 md:shrink-0">
            {banner.primary && (
              <Button
                size="sm"
                variant="ghost"
                className="bg-mod/15 text-mod-text hover:bg-mod/25"
                onClick={() => onAction(banner.primary.action, banner)}
              >
                {banner.primary.label}
              </Button>
            )}
            {banner.secondary && (
              <Button size="sm" variant="ghost" onClick={() => onAction(banner.secondary.action, banner)}>
                {banner.secondary.label}
              </Button>
            )}
          </div>
        )}
      </div>
      {banner.dismissible && (
        <button
          type="button"
          onClick={() => onDismiss(banner)}
          aria-label={`Dismiss: ${banner.title}`}
          className={cn(
            'grid h-10 w-10 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 md:h-8 md:w-8',
            tone.ring,
          )}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  )
}

const ROTATE_MS = 9000

/**
 * Several banners in the one banner slot, shown one at a time, with arrows and dots. It rotates by itself every few seconds, but never while the
 * pointer or keyboard focus is inside it and never when the person asked their device for less motion. A single banner shows no controls at all.
 */
export function BannerCarousel({ banners, onAction, onDismiss, rotateMs = ROTATE_MS }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const count = banners.length
  const at = Math.min(index, count - 1)
  const rotate = count > 1 && !paused && !motionOff() && rotateMs > 0
  useEffect(() => {
    if (!rotate) return
    const t = setInterval(() => setIndex((i) => (i + 1) % count), rotateMs)
    return () => clearInterval(t)
  }, [rotate, count, rotateMs])
  const go = (n) => setIndex(((n % count) + count) % count)
  const current = banners[at]
  if (!current) return null
  return (
    <div
      role="region"
      aria-roledescription={count > 1 ? 'carousel' : undefined}
      aria-label="Announcements"
      className="relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPaused(false)}
    >
      <AnimatePresence mode="wait" initial={false}>
        <m.div
          key={current.key}
          initial={{ opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -12, transition: { duration: duration.fast } }}
          transition={{ duration: duration.base, ease: ease.out }}
          aria-live={rotate ? 'off' : 'polite'}
        >
          <BannerCard banner={current} onAction={onAction} onDismiss={onDismiss} className={count > 1 ? 'pb-6' : undefined} />
        </m.div>
      </AnimatePresence>
      {count > 1 && (
        <div className="pointer-events-none absolute bottom-1 left-1/2 flex -translate-x-1/2 items-center gap-1 md:bottom-0.5">
          <button
            type="button"
            aria-label="Previous announcement"
            onClick={() => go(at - 1)}
            className="pointer-events-auto hidden h-5 w-5 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod md:grid"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
          </button>
          {banners.map((b, i) => (
            <button
              key={b.key}
              type="button"
              aria-label={`Show announcement ${i + 1} of ${count}`}
              aria-current={i === at ? 'true' : undefined}
              onClick={() => go(i)}
              className="pointer-events-auto grid h-5 w-4 place-items-center focus-visible:outline-none"
            >
              <span className={cn('h-1.5 rounded-full transition-all', i === at ? 'w-4 bg-foreground/70' : 'w-1.5 bg-foreground/25')} />
            </button>
          ))}
          <button
            type="button"
            aria-label="Next announcement"
            onClick={() => go(at + 1)}
            className="pointer-events-auto hidden h-5 w-5 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod md:grid"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}

// On the page its button leads to, the button would do nothing.
const withoutLinkToHere = (b, path) => (b.primary?.action.type === 'route' && b.primary.action.to === path ? { ...b, primary: null } : b)

const NONE = []

/** What this page shows of the engine's choice (see `slotOpen`), and whether the page is in use. `late`: it was there before this code was. */
function useCalmly(chosen, late) {
  const [inUse, setInUse] = useState(late)
  const [wasOpen, setWasOpen] = useState(false)
  useEffect(() => {
    let timer
    const look = () => {
      clearTimeout(timer)
      if (document.visibilityState === 'hidden') setInUse(false)
      else timer = setTimeout(() => setInUse(true), PAGE_OPENS_MS)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  const open = slotOpen({ banners: chosen, inUse, wasOpen })
  if (open !== wasOpen) setWasOpen(open)
  return [open ? chosen : NONE, inUse]
}

/**
 * The banner slot at the top of a page. It shows what the engine chose (see useBannerSource) and does three things about it: takes it in without moving a
 * page that is in use, counts each banner as seen once it has been on screen for a moment (that is what frequency limits count), and runs the buttons.
 */
export function GlobalBanner({ late = false }) {
  const [visible, inUse] = useCalmly(useBannerFeed().visible, late)
  const { pathname } = useLocation()
  const run = useBannerActions()
  const onAction = useCallback((action, banner) => run(action, banner), [run])
  const seen = useRef(new Set())
  const signature = visible.map((b) => b.key).join('|')
  useEffect(() => {
    if (!visible.length) return
    const t = setTimeout(() => {
      const fresh = visible.filter((b) => !bannerStore.session().shown.has(b.key)).map((b) => b.key)
      if (!fresh.length) return
      bannerStore.markShown(fresh)
      bannerActions.impressions(fresh)
      fresh.forEach((k) => seen.current.add(k))
    }, 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature stands for the list
  }, [signature])
  return (
    <AnimatePresence initial={false}>
      {visible.length > 0 && (
        <m.div
          key="banner-slot"
          data-testid="banner-slot"
          initial={inUse && !motionOff() ? { height: 0, opacity: 0 } : false}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0, transition: { duration: duration.base, ease: ease.in } }}
          transition={{ duration: duration.slow ?? 0.3, ease: ease.out }}
          className="overflow-hidden"
        >
          {/* The app's own colour on every page: in the page's, the button on Habits would be red. */}
          <div data-module="dashboard" className="pb-4 md:pb-5">
            <BannerCarousel
              banners={visible.map((b) => withoutLinkToHere(b, pathname))}
              onAction={onAction}
              onDismiss={bannerActions.dismiss}
            />
          </div>
        </m.div>
      )}
    </AnimatePresence>
  )
}
