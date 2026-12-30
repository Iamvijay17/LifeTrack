import { useSyncExternalStore } from 'react'

// Whether the sync window is open. It lives outside React so the header pill, the offline banner and the profile menu can all open it, also in the moment
// before the window itself is here (AfterFirstPaint brings it): then it opens as soon as it is.
let isOpen = false
const subs = new Set()
export const openSyncCenter = (v = true) => {
  isOpen = v
  subs.forEach((f) => f())
}
export const useSyncCenterOpen = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => isOpen,
  )
