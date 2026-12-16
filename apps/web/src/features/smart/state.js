import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  dismissBanner,
  markTip,
  markWhatsNewSeen,
  recordImpression,
  resetDismissals,
  setBannerPrefs,
  setSkipped,
} from '@lifetrack/core/banners'
import { createBannerStore } from '@lifetrack/core/bannerStore'
import { patch } from '@/hooks/store'
import { useAuth } from '@/hooks/useAuth'
import { useSettings } from '@/hooks/useSettings'
import { db } from '@/services/db'

// What this person did about banners (dismissed, seen, skipped, preferences), in one small store. Rules and merging live in @lifetrack/core; this file
// only supplies the storage: this browser (keyed by account, so two people sharing a browser never see each other's) and the account's own copy
// (user_settings.banner_state), which every other device and the phone read too. A failed account write (offline, or the column does not exist yet
// because migration 0037 has not been run) keeps working from this browser.
const KEY = (uid) => `lifetrack:banners:${uid}`
let uid = null
let remoteOk = false // the account's settings row has the banner_state column

const readLocal = (id) => {
  try {
    return JSON.parse(localStorage.getItem(KEY(id)) ?? '{}')
  } catch {
    return {}
  }
}

const needColumn = () => {
  if (!remoteOk) throw new Error('banner_state is not available on this account yet')
}

const store = createBannerStore({
  saveLocal: (state) => {
    if (!uid) return
    try {
      localStorage.setItem(KEY(uid), JSON.stringify(state))
    } catch {
      /* private mode or full storage: the account copy still holds it */
    }
  },
  readRemote: async () => {
    needColumn()
    return (await db.list('user_settings'))[0]?.banner_state
  },
  saveRemote: async (state) => {
    needColumn()
    const rows = await db.upsert('user_settings', [{ banner_state: state }], { onConflict: 'user_id' })
    patch('user_settings', rows)
  },
})

/** Start the store for a signed-in person (their copy from this browser first; the account's copy is folded in by `useBannerSync`). */
export function startBannerStore(id) {
  uid = id
  store.start(readLocal(id))
}
export function stopBannerStore() {
  void store.flush()
  store.stop()
  uid = null
}
export const bannerStore = store

/** Forget the saved copy of a person (used when they sign out, so a shared browser keeps nothing about them). */
export const forgetBannerState = (id) => {
  try {
    localStorage.removeItem(KEY(id))
  } catch {
    /* nothing was kept */
  }
}

/** The longest the banners wait for the account's copy before going ahead with what this browser knows. */
export const ACCOUNT_WAIT_MS = 8000

/**
 * Mount once in the signed-in shell: loads this account's banner state, folds in the account copy and changes made on other devices. Returns true once
 * the account copy has arrived, its read has failed, or `ACCOUNT_WAIT_MS` has passed. Choosing banners before that would bring back ones already
 * dismissed (signing out removes this browser's copy).
 */
export function useBannerSync() {
  const { user } = useAuth()
  const { row, loading, settings } = useSettings()
  const id = user?.id ?? null
  const [settled, setSettled] = useState(null) // the account that no longer needs waiting for
  useEffect(() => {
    if (!id) return
    startBannerStore(id)
    const flush = () => void bannerStore.flush()
    const retry = () => void bannerStore.retry()
    window.addEventListener('pagehide', flush)
    window.addEventListener('online', retry)
    window.addEventListener('focus', retry)
    const timer = setTimeout(() => setSettled(id), ACCOUNT_WAIT_MS)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('online', retry)
      window.removeEventListener('focus', retry)
      stopBannerStore()
    }
  }, [id])
  const remote = settings.banner_state
  useEffect(() => {
    remoteOk = !!row && 'banner_state' in row
    if (!id || loading) return
    if (remoteOk) bannerStore.receiveRemote(remote)
    setSettled(id)
  }, [id, loading, row, remote])
  return !!id && settled === id
}

const subscribe = (f) => bannerStore.subscribe(f)
/** The saved banner state (always valid). Re-renders when it changes. */
export const useBannerState = () => useSyncExternalStore(subscribe, bannerStore.get)

export const bannerActions = {
  dismiss: (banner) => bannerStore.update((s, now) => dismissBanner(s, banner, now)),
  impressions: (keys) => bannerStore.update((s, now) => keys.reduce((acc, k) => recordImpression(acc, k, now), s)),
  skip: (fieldKeys, on = true) => bannerStore.update((s, now) => setSkipped(s, fieldKeys, on, now)),
  tip: (id) => bannerStore.update((s, now) => markTip(s, id, now)),
  releaseSeen: (version) => bannerStore.update((s, now) => markWhatsNewSeen(s, version, now)),
  prefs: (change) => bannerStore.update((s, now) => setBannerPrefs(s, change, now)),
  showAgain: () => bannerStore.update((s, now) => resetDismissals(s, now)),
}

// ------------------------------------------------------------------------------------------------------------------- one-off local banners
// A banner that exists only in this tab and only for a short while ("Your profile is complete"). It is never saved or synced.
let locals = []
const localSubs = new Set()
const emitLocal = () => localSubs.forEach((f) => f())
export const localBanners = () => locals
export function pushLocalBanner(banner, { ttlMs = 60_000, now = Date.now() } = {}) {
  locals = [...locals.filter((b) => b.key !== banner.key), { ...banner, source: 'local', ends_at: new Date(now + ttlMs).toISOString() }]
  emitLocal()
}
export const useLocalBanners = () => useSyncExternalStore((f) => (localSubs.add(f), () => localSubs.delete(f)), localBanners)
export const clearLocalBanners = () => {
  locals = []
  emitLocal()
}

// ----------------------------------------------------------------------------------------------------------------- the computed selection
let feed = { visible: [], hidden: [] }
const feedSubs = new Set()
export const publishFeed = (next) => {
  if (
    JSON.stringify(next.visible.map((b) => b.key)) === JSON.stringify(feed.visible.map((b) => b.key)) &&
    JSON.stringify(next.visible) === JSON.stringify(feed.visible)
  )
    return
  feed = next
  feedSubs.forEach((f) => f())
}
/** The banners to show now, as chosen by the engine. */
export const useBannerFeed = () =>
  useSyncExternalStore(
    (f) => (feedSubs.add(f), () => feedSubs.delete(f)),
    () => feed,
  )

// ------------------------------------------------------------------------------------------------------------------------ open dialogs
let modal = null // { modal: 'missing-info'|'setup-checklist'|'whats-new', section? }
const modalSubs = new Set()
const setModal = (next) => {
  modal = next
  modalSubs.forEach((f) => f())
}
export const openSmartModal = (m) => setModal({ ...m })
export const closeSmartModal = () => modal && setModal(null)
export const useSmartModal = () =>
  useSyncExternalStore(
    (f) => (modalSubs.add(f), () => modalSubs.delete(f)),
    () => modal,
  )

/** How old the account is, or Infinity when we cannot tell (so an unknown age never hides anything). */
export const accountAgeMs = (user, nowMs) => {
  const t = Date.parse(user?.created_at ?? '')
  return Number.isFinite(t) ? Math.max(0, nowMs - t) : Infinity
}
