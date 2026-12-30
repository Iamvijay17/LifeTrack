import { useCallback } from 'react'
import { Linking } from 'react-native'
import { useRouter } from 'expo-router'
import { sectionOf, skipKey } from '@lifetrack/core/setupCompletion'
import { api, store } from '../../data/client'
import { saveSettings, type Settings } from '../../hooks/useSettings'
import { authService } from '../../lib/supabase'
import { webLinkToRoute } from '../../lib/deepLinks'
import { showSmartToast } from './SmartToast'
import { bannerActions, openSmartModal } from './state'
import type { Banner, BannerAction, SetupOp } from './types'

/** The field keys the "don't ask again" button covers for a section. */
export const sectionSkipKeys = (section: string) => (sectionOf(section)?.fields ?? []).map((f: { key: string }) => skipKey(section, f.key))

/** Kinds that are done with once the person has acted on them. */
const SPENT_AFTER_USE = new Set(['promo', 'offer', 'feature'])

/**
 * What a banner's buttons do. Returns `run(action, banner)`. Only the fixed set of action types the engine allows (@lifetrack/core/banners
 * normalizeAction) reaches here, and a web path is turned into the phone's own route the same way a notification's link is.
 */
export function useBannerActions() {
  const router = useRouter()
  return useCallback((action: BannerAction | null | undefined, banner?: Banner) => {
    if (!action) return
    switch (action.type) {
      case 'route': router.push(webLinkToRoute(action.to) as never); break
      case 'url': void Linking.openURL(action.href).catch(() => {}); break
      case 'modal': openSmartModal({ modal: action.modal, section: action.section }); break
      case 'drawer': router.push('/module/notifications' as never); break
      case 'skip': {
        const keys = sectionSkipKeys(action.section)
        bannerActions.skip(keys, true)
        showSmartToast({ id: `skip:${action.section}`, tone: 'info', title: 'Okay, we won’t ask again', description: 'You can still add it any time from the setup checklist in Settings.', action: { label: 'Undo', onPress: () => bannerActions.skip(keys, false) } })
        return
      }
      case 'dismiss': if (banner) bannerActions.dismiss(banner); return
      default: return
    }
    // Someone who followed an announcement has seen it: it does not need to stay.
    if (banner && SPENT_AFTER_USE.has(banner.kind) && action !== banner.secondary?.action) bannerActions.dismiss(banner)
  }, [router])
}

/**
 * Runs the writes `planSave` made, one at a time and in order; a failure stops the rest and is thrown so the form can say what went wrong and keep what
 * was typed. `settings` are the ones the writes were planned on, `newId` is for the record they add (see api.addRow). Goes through the same store as every other screen, so the screens, the completion percentage and the banners update at once.
 */
export async function applySetupOps(ops: SetupOp[], settings: Settings, newId: string) {
  for (const op of ops) {
    if (op.auth === 'display_name') {
      await authService!.updateDisplayName(op.value)
      await store.load('profiles')
      const profile = store.peek('profiles')[0]
      if (profile) await store.update('profiles', profile.id, { display_name: op.value }).catch(() => {})
    } else if (op.table === 'user_settings') await saveSettings(op.row, settings)
    else if (op.op === 'upsert') await store.upsert(op.table, op.row, { onConflict: op.onConflict })
    else if (op.op === 'insert') await api.addRow(op.table, newId, op.row)
  }
}
