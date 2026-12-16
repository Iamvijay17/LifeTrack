import { useEffect, useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { dismissBanner, markTip, markWhatsNewSeen, recordImpression, resetDismissals, setBannerPrefs, setSkipped } from '@lifetrack/core/banners'
import { createBannerStore } from '@lifetrack/core/bannerStore'
import { createOverlayCoordinator } from '@lifetrack/core/overlays'
import { store } from '../../data/client'
import { useAuth } from '../../providers/AuthProvider'
import { useSettings } from '../../hooks/useSettings'

// What this person did about banners (dismissed, seen, skipped, preferences) in one small store. Rules and merging live in @lifetrack/core, shared with
// the web app; this file only supplies the storage: this phone (AsyncStorage, keyed by account) and the account's own copy (user_settings.banner_state),
// which the web app reads and writes too. If the account copy cannot be written (offline, or migration 0037 not run yet) the phone's copy keeps working.
const KEY = (uid: string) => `lifetrack:banners:${uid}`
let uid: string | null = null
let remoteOk = false // the account's settings row has the banner_state column

const bannerStore = createBannerStore({
  saveLocal: (state: unknown) => { if (uid) AsyncStorage.setItem(KEY(uid), JSON.stringify(state)).catch(() => {}) },
  saveRemote: async (state: unknown) => {
    if (!remoteOk) throw new Error('banner_state is not available on this account yet')
    await store.upsert('user_settings', { banner_state: state }, { onConflict: 'user_id' })
  },
})
export { bannerStore }

async function readLocal(id: string) {
  try { return JSON.parse((await AsyncStorage.getItem(KEY(id))) ?? '{}') } catch { return {} }
}
/** Start the store for a signed-in person: this phone's copy first, then the account's copy is folded in by `useBannerSync`. */
export async function startBannerStore(id: string) {
  const local = await readLocal(id)
  uid = id
  bannerStore.start(local)
}
export function stopBannerStore() {
  void bannerStore.flush()
  bannerStore.stop()
  uid = null
}
export const forgetBannerState = (id: string) => AsyncStorage.removeItem(KEY(id)).catch(() => {})

/** Mount once in the signed-in layout: loads this account's banner state and folds in the account copy and changes made on other devices. */
export function useBannerSync() {
  const { session } = useAuth()
  const { row, loading, settings } = useSettings()
  const id = session?.user?.id ?? null
  useEffect(() => {
    if (!id) return
    let alive = true
    void startBannerStore(id).then(() => { if (!alive) stopBannerStore() })
    return () => { alive = false; stopBannerStore() }
  }, [id])
  const remote = (settings as any).banner_state
  useEffect(() => {
    remoteOk = !!row && 'banner_state' in row
    if (id && !loading && remoteOk) bannerStore.receiveRemote(remote)
  }, [id, loading, row, remote])
}

const subscribe = (f: () => void) => bannerStore.subscribe(f)
/** The saved banner state (always valid). Re-renders when it changes. */
export const useBannerState = () => useSyncExternalStore(subscribe, bannerStore.get) as ReturnType<typeof bannerStore.get>

export const bannerActions = {
  dismiss: (banner: any) => bannerStore.update((s: any, now: number) => dismissBanner(s, banner, now)),
  impressions: (keys: string[]) => bannerStore.update((s: any, now: number) => keys.reduce((acc, k) => recordImpression(acc, k, now), s)),
  skip: (fieldKeys: string[], on = true) => bannerStore.update((s: any, now: number) => setSkipped(s, fieldKeys, on, now)),
  tip: (id: string) => bannerStore.update((s: any, now: number) => markTip(s, id, now)),
  releaseSeen: (version: string) => bannerStore.update((s: any, now: number) => markWhatsNewSeen(s, version, now)),
  prefs: (change: Record<string, boolean>) => bannerStore.update((s: any, now: number) => setBannerPrefs(s, change, now)),
  showAgain: () => bannerStore.update((s: any, now: number) => resetDismissals(s, now)),
}

// ---------------------------------------------------------------------------------------------------------------- one-off local banners
let locals: any[] = []
const localSubs = new Set<() => void>()
const emitLocal = () => localSubs.forEach((f) => f())
export function pushLocalBanner(banner: any, { ttlMs = 60_000, now = Date.now() } = {}) {
  locals = [...locals.filter((b) => b.key !== banner.key), { ...banner, source: 'local', ends_at: new Date(now + ttlMs).toISOString() }]
  emitLocal()
}
export const useLocalBanners = () => useSyncExternalStore((f) => { localSubs.add(f); return () => { localSubs.delete(f) } }, () => locals)
export const clearLocalBanners = () => { locals = []; emitLocal() }

// -------------------------------------------------------------------------------------------------------------------- the computed selection
export interface Feed { visible: any[]; hidden: any[] }
let feed: Feed = { visible: [], hidden: [] }
const feedSubs = new Set<() => void>()
export const publishFeed = (next: Feed) => {
  if (JSON.stringify(next.visible) === JSON.stringify(feed.visible)) return
  feed = next
  feedSubs.forEach((f) => f())
}
/** The banners to show now, as chosen by the engine. */
export const useBannerFeed = () => useSyncExternalStore((f) => { feedSubs.add(f); return () => { feedSubs.delete(f) } }, () => feed)

// ---------------------------------------------------------------------------------------------------------------------------- open sheets
export interface SmartModal { modal: 'missing-info' | 'setup-checklist' | 'whats-new'; section?: string }
let modal: SmartModal | null = null
const modalSubs = new Set<() => void>()
const setModal = (next: SmartModal | null) => { modal = next; modalSubs.forEach((f) => f()) }
export const openSmartModal = (m: SmartModal) => setModal({ ...m })
export const closeSmartModal = () => { if (modal) setModal(null) }
export const useSmartModal = () => useSyncExternalStore((f) => { modalSubs.add(f); return () => { modalSubs.delete(f) } }, () => modal)

// ----------------------------------------------------------------------------------------------------------------------------- the one sheet slot
/** Two sheets never open at once: the setup forms and the release notes ask for the slot, and wait in line. */
export const overlays = createOverlayCoordinator()
export function useOverlaySlot(id: string, wanted: boolean, { priority = 0, passive = false } = {}) {
  const current = useSyncExternalStore(overlays.subscribe, overlays.current, () => null)
  useEffect(() => {
    if (!wanted) return
    overlays.request(id, { priority, passive })
    return () => overlays.release(id)
  }, [id, wanted, priority, passive])
  return wanted && current === id
}

/** How old the account is, or Infinity when we cannot tell (so an unknown age never hides anything). */
export const accountAgeMs = (user: { created_at?: string } | null | undefined, nowMs: number) => {
  const t = Date.parse(user?.created_at ?? '')
  return Number.isFinite(t) ? Math.max(0, nowMs - t) : Infinity
}
