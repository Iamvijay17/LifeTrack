import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { dismissBanner, markTip, markWhatsNewSeen, recordImpression, resetDismissals, setBannerPrefs, setSkipped } from '@lifetrack/core/banners'
import { createBannerStore } from '@lifetrack/core/bannerStore'
import { createOverlayCoordinator } from '@lifetrack/core/overlays'
import { listTable, store } from '../../data/client'
import { useAuth } from '../../providers/AuthProvider'
import { useSettings } from '../../hooks/useSettings'
import type { RowOf } from '../../data/rows'
import type { Banner, BannerCandidate, BannerState } from './types'

// What this person did about banners (dismissed, seen, skipped, preferences) in one small store. Rules and merging live in @lifetrack/core, shared with
// the web app; this file only supplies the storage: this phone (AsyncStorage, keyed by account) and the account's own copy (user_settings.banner_state),
// which the web app reads and writes too. If the account copy cannot be written (offline, or migration 0037 not run yet) the phone's copy keeps working.
const KEY = (uid: string) => `lifetrack:banners:${uid}`
let uid: string | null = null
let remoteOk = false // the account's settings row has the banner_state column

const needColumn = () => { if (!remoteOk) throw new Error('banner_state is not available on this account yet') }

const bannerStore = createBannerStore({
  saveLocal: (state: unknown) => { if (uid) AsyncStorage.setItem(KEY(uid), JSON.stringify(state)).catch(() => {}) },
  readRemote: async () => {
    needColumn()
    return ((await listTable('user_settings')) as RowOf<'user_settings'>[])[0]?.banner_state
  },
  saveRemote: async (state: BannerState) => {
    needColumn()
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

/** The longest the banners wait for the account's copy before going ahead with what this phone knows. */
export const ACCOUNT_WAIT_MS = 8000
const RETRY_MS = 60_000

/**
 * Mount once in the signed-in layout: loads this account's banner state and folds in the account copy and changes made on other devices. Returns true
 * once the account copy has arrived, its read has failed, or `ACCOUNT_WAIT_MS` has passed. Choosing banners before that would bring back ones already
 * dismissed (signing out removes this phone's copy).
 */
export function useBannerSync() {
  const { session } = useAuth()
  const { row, loading, settings } = useSettings()
  const id = session?.user?.id ?? null
  const [started, setStarted] = useState<string | null>(null) // whose copy on this phone has been read
  const [settled, setSettled] = useState<string | null>(null) // the account that no longer needs waiting for
  useEffect(() => {
    if (!id) return
    let alive = true
    void startBannerStore(id).then(() => { if (alive) setStarted(id); else stopBannerStore() })
    const timer = setTimeout(() => setSettled(id), ACCOUNT_WAIT_MS)
    // A write that failed (no signal) is sent again when the app is in front, and every minute it stays there.
    const retry = () => void bannerStore.retry()
    const again = setInterval(retry, RETRY_MS)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') retry() })
    return () => { alive = false; clearTimeout(timer); clearInterval(again); sub.remove(); setStarted(null); stopBannerStore() }
  }, [id])
  const remote = settings.banner_state
  useEffect(() => {
    remoteOk = !!row && 'banner_state' in row
    if (!id || started !== id || loading) return // the store drops what arrives before it has started
    if (remoteOk) bannerStore.receiveRemote(remote)
    setSettled(id)
  }, [id, started, loading, row, remote])
  return !!id && settled === id
}

const subscribe = (f: () => void) => bannerStore.subscribe(f)
/** The saved banner state (always valid). Re-renders when it changes. */
export const useBannerState = () => useSyncExternalStore(subscribe, bannerStore.get) as ReturnType<typeof bannerStore.get>

export const bannerActions = {
  dismiss: (banner: Banner) => bannerStore.update((s: BannerState, now: number) => dismissBanner(s, banner, now)),
  impressions: (keys: string[]) => bannerStore.update((s: BannerState, now: number) => keys.reduce((acc, k) => recordImpression(acc, k, now), s)),
  skip: (fieldKeys: string[], on = true) => bannerStore.update((s: BannerState, now: number) => setSkipped(s, fieldKeys, on, now)),
  tip: (id: string) => bannerStore.update((s: BannerState, now: number) => markTip(s, id, now)),
  releaseSeen: (version: string) => bannerStore.update((s: BannerState, now: number) => markWhatsNewSeen(s, version, now)),
  prefs: (change: Record<string, boolean>) => bannerStore.update((s: BannerState, now: number) => setBannerPrefs(s, change, now)),
  showAgain: () => bannerStore.update((s: BannerState, now: number) => resetDismissals(s, now)),
}

// ---------------------------------------------------------------------------------------------------------------- one-off local banners
let locals: BannerCandidate[] = []
const localSubs = new Set<() => void>()
const emitLocal = () => localSubs.forEach((f) => f())
/** With `source: 'signal'` the message waits for the next page. Without, it is the answer to something the person has just done, and comes at once. */
export function pushLocalBanner(banner: BannerCandidate, { ttlMs = 60_000, now = Date.now() } = {}) {
  locals = [...locals.filter((b) => b.key !== banner.key), { source: 'local', ...banner, ends_at: new Date(now + ttlMs).toISOString() }]
  emitLocal()
}
export const useLocalBanners = () => useSyncExternalStore((f) => { localSubs.add(f); return () => { localSubs.delete(f) } }, () => locals)
export const clearLocalBanners = () => { locals = []; emitLocal() }

// -------------------------------------------------------------------------------------------------------------------- the computed selection
export interface Feed { visible: Banner[]; hidden: { key: string; reason: string }[] }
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
