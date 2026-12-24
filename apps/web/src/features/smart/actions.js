import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { sectionOf, skipKey } from '@lifetrack/core/setupCompletion'
import { openNotificationDrawer } from '@/features/notifications/drawerState'
import { auth } from '@/services/auth'
import { saveSettings } from '@/hooks/settingsSave'
import * as store from '@/hooks/store'
import { showSmartToast } from './SmartToast'
import { bannerActions, openSmartModal } from './state'

/** The field keys the "don't ask again" switch covers for a section. */
export const sectionSkipKeys = (section) => (sectionOf(section)?.fields ?? []).map((f) => skipKey(section, f.key))

/** Kinds that are done with once the person has acted on them. */
const SPENT_AFTER_USE = new Set(['promo', 'offer', 'feature'])

/**
 * What a banner's buttons do. Returns `run(action, banner)`. Only the fixed set of action types the engine allows (@lifetrack/core/banners
 * normalizeAction) reaches here; the cases below are the whole list.
 */
export function useBannerActions() {
  const navigate = useNavigate()
  return useCallback(
    (action, banner) => {
      if (!action) return
      switch (action.type) {
        case 'route':
          navigate(action.to)
          break
        case 'url':
          window.open(action.href, '_blank', 'noopener,noreferrer')
          break
        case 'modal':
          openSmartModal({ modal: action.modal, section: action.section })
          break
        case 'drawer':
          openNotificationDrawer()
          break
        case 'skip': {
          const keys = sectionSkipKeys(action.section)
          bannerActions.skip(keys, true)
          showSmartToast({
            id: `skip:${action.section}`,
            tone: 'info',
            title: 'Okay, we won’t ask again',
            description: 'You can still add it any time from the setup checklist in Settings.',
            action: { label: 'Undo', onClick: () => bannerActions.skip(keys, false) },
          })
          return
        }
        case 'dismiss':
          if (banner) bannerActions.dismiss(banner)
          return
        default:
          return
      }
      // Someone who followed an announcement has seen it: it does not need to stay.
      if (banner && SPENT_AFTER_USE.has(banner.kind) && action !== banner.secondary?.action) bannerActions.dismiss(banner)
    },
    [navigate],
  )
}

/**
 * Runs the writes `planSave` made. One at a time, in order; a failure stops the rest and is thrown so the form can say what went wrong and keep what
 * was typed. `settings` are the ones the writes were planned on. Goes through the same store as every other screen, so the screens, the completion percentage and the banners update at once.
 */
export async function applySetupOps(ops, settings) {
  for (const op of ops) {
    if (op.auth === 'display_name') {
      await auth.updateDisplayName(op.value)
      await store.load('profiles')
      const profile = store.peek('profiles')[0]
      if (profile) await store.update('profiles', profile.id, { display_name: op.value }).catch(() => {})
    } else if (op.table === 'user_settings') await saveSettings(op.row, settings)
    else if (op.op === 'upsert') await store.upsert(op.table, op.row, { onConflict: op.onConflict })
    else if (op.op === 'insert') await store.insert(op.table, op.row)
  }
}
