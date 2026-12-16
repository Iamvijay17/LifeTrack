import { useEffect, useSyncExternalStore } from 'react'
import { createOverlayCoordinator } from '@lifetrack/core/overlays'

/** The one dialog slot. The setup forms, the release notes and the guided setup all ask for it, so two dialogs never open at once. */
export const overlays = createOverlayCoordinator()

/**
 * Hold the dialog slot while `wanted` is true. Returns true when the slot is yours and the dialog may be drawn; false while another dialog has it
 * (the request waits in line and `true` comes back when it is your turn). A dialog the person opened (`passive: false`) takes the slot from a passive
 * one such as the release notes.
 */
export function useOverlaySlot(id, wanted, { priority = 0, passive = false } = {}) {
  const current = useSyncExternalStore(overlays.subscribe, overlays.current, () => null)
  useEffect(() => {
    if (!wanted) return
    overlays.request(id, { priority, passive })
    return () => overlays.release(id)
  }, [id, wanted, priority, passive])
  return wanted && current === id
}
