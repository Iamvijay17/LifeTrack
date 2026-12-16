import { useEffect, useState } from 'react'
import { MissingInfoSheet } from './MissingInfoSheet'
import { SetupChecklistSheet } from './SetupChecklist'
import { SmartToastHost } from './SmartToast'
import { WhatsNewSheet } from './WhatsNewSheet'
import { useBannerSync } from './state'
import { useBannerSource } from './useBannerSource'

function BannerSource() { useBannerSource(); return null }

/**
 * Mounted once in the signed-in layout. Syncs the banner state, and a moment after the app opens (so it never competes with the screen the person
 * asked for) starts choosing banners and offers the sheets the banners open. Only one sheet is ever open at a time.
 */
export function SmartUiHost({ delayMs = 2000 }: { delayMs?: number }) {
  const accountKnown = useBannerSync()
  const [ready, setReady] = useState(delayMs === 0)
  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setReady(true), delayMs)
    return () => clearTimeout(t)
  }, [ready, delayMs])
  return (
    <>
      {ready && accountKnown ? <BannerSource /> : null}
      <MissingInfoSheet />
      <SetupChecklistSheet />
      {ready && accountKnown ? <WhatsNewSheet /> : null}
      <SmartToastHost />
    </>
  )
}
