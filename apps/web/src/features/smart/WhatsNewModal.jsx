import { useNavigate } from 'react-router-dom'
import { releaseNotes, pendingRelease } from '@lifetrack/core/whatsNew'
import { Dialog } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { useOnboarding } from '@/hooks/useOnboarding'
import { APP_VERSION } from '@/lib/version'
import { compareVersions } from '@lifetrack/core/banners'
import { useOverlaySlot } from './overlay'
import { accountAgeMs, bannerActions, closeSmartModal, useBannerState, useSmartModal } from './state'
import { BannerIcon } from './visuals'

/**
 * The release notes. Two ways in: on its own, once, for the newest release the person has not seen (a passive dialog: it waits for any dialog the
 * person opened, and for the guided setup), or on purpose from an announcement's button. Closing it either way records that the release was read.
 */
export function WhatsNewModal({ now = () => Date.now() }) {
  const { user } = useAuth()
  const state = useBannerState()
  const onboarding = useOnboarding()
  const modal = useSmartModal()
  const navigate = useNavigate()
  const asked = modal?.modal === 'whats-new'
  const automatic = pendingRelease(state, {
    appVersion: APP_VERSION,
    platform: 'web',
    accountAgeMs: accountAgeMs(user, now()),
    onboardingStatus: onboarding.status,
  })
  // On request: the newest entry this version contains, seen or not.
  const requested = asked
    ? releaseNotes().find((e) => compareVersions(e.version, APP_VERSION) <= 0 && (!e.platforms || e.platforms.includes('web')))
    : null
  const entry = asked ? requested : automatic
  const granted = useOverlaySlot('whats-new', !!entry, { passive: !asked, priority: 10 })
  if (!granted || !entry) return null
  const close = () => {
    bannerActions.releaseSeen(entry.version)
    closeSmartModal()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={`What’s new · ${entry.title}`}
      description={`Version ${entry.version}`}
      footer={<Button onClick={close}>Got it</Button>}
    >
      <ul className="space-y-3.5" aria-label="Highlights">
        {entry.highlights.map((h) => (
          <li key={h.title} className="flex gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-mod/15 text-mod-text">
              <BannerIcon name={h.icon} className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{h.title}</p>
              <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{h.body}</p>
              {h.to && (
                <button
                  type="button"
                  onClick={() => {
                    close()
                    navigate(h.to)
                  }}
                  className="mt-1 rounded text-[13px] font-medium text-mod-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mod"
                >
                  Take me there
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
