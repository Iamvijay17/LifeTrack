import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { healthConnect } from './index'
import { closeGate, useHealthAccount } from './useHealthAccount'

/** Mounted once for the signed-in, unlocked app: imports when it opens and when it returns to the front, at most every half hour. Android only. */
export function HealthConnectRunner() {
  const { account, locked } = useHealthAccount()
  useEffect(() => closeGate, [])
  useEffect(() => {
    if (Platform.OS !== 'android' || !account || locked) return
    let live = true
    // Offline, busy or refused: nothing was written, and the next opening tries again. The Health Connect screen shows errors for a sync asked for by hand.
    const run = () => { if (live) healthConnect.sync(account).catch(() => {}) }
    run()
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run() })
    return () => { live = false; sub.remove() }
  }, [account, locked])
  return null
}
