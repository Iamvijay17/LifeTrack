import { useEffect, useState } from 'react'
import { Dialog } from '@/components/ui/dialog'
import { useOnboarding } from '@/hooks/useOnboarding'
import { MissingInfoModal } from './MissingInfoModal'
import { SetupChecklist } from './SetupChecklist'
import { WhatsNewModal } from './WhatsNewModal'
import { useOverlaySlot } from './overlay'
import { closeSmartModal, useBannerSync, useSmartModal } from './state'
import { useBannerSource } from './useBannerSource'

/** The setup checklist as a dialog (opened by the "finish setting up" banner). */
function SetupChecklistDialog() {
  const modal = useSmartModal()
  const granted = useOverlaySlot('setup-checklist', modal?.modal === 'setup-checklist', { priority: 40 })
  if (!granted) return null
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && closeSmartModal()}
      title="Finish setting up"
      description="Only what is missing is listed. Skipped items can be added any time."
    >
      <SetupChecklist />
    </Dialog>
  )
}

/** Chooses the banners, a moment after the app opens so it never competes with the page the person came for. */
function BannerSource() {
  useBannerSource()
  return null
}

/**
 * Everything the smart banner system needs, mounted once in the signed-in shell: it loads this account's banner state, decides what to show once the
 * page has settled, and owns the dialogs a banner can open. While the guided setup is open it steps aside entirely (same questions, one at a time).
 */
export function SmartUiHost({ delayMs = 2000 }) {
  const accountKnown = useBannerSync()
  const onboarding = useOnboarding()
  const guided = onboarding.status === 'in_progress'
  const [ready, setReady] = useState(delayMs === 0)
  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setReady(true), delayMs)
    return () => clearTimeout(t)
  }, [ready, delayMs])
  // The guided setup is its own dialog. Hold the slot for it, and close anything of ours that was open when it began.
  const modal = useSmartModal()
  useOverlaySlot('onboarding', guided, { priority: 100 })
  useEffect(() => {
    if (guided && modal) closeSmartModal()
  }, [guided, modal])
  return (
    <>
      {ready && accountKnown && <BannerSource />}
      <MissingInfoModal />
      <SetupChecklistDialog />
      {ready && accountKnown && <WhatsNewModal />}
    </>
  )
}
