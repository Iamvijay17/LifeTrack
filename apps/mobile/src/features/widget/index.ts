// The real, device-backed widget (native modules injected into the testable service in ./widgetService.ts).
import * as SecureStore from 'expo-secure-store'
import { getWidgetInfo, requestWidgetUpdate } from 'react-native-android-widget'
import { isNotInstalled, isSessionEnded } from '@lifetrack/data'
import { listTable, store } from '../../data/client'
import type { DbAdapter } from '../../data/queryStore'
import { createChunkedStorage } from '../../lib/chunkedStorage'
import { security } from '../../lib/security'
import { authService, db } from '../../lib/supabase'
import { renderToday } from './TodayWidget'
import { createWidgetService } from './widgetService'

/** Must match the widget's `name` in app.config.ts. */
export const WIDGET_NAME = 'TodayWidget'

export const widget = createWidgetService({
  db: { ...(db as unknown as DbAdapter), list: listTable },
  userId: async () => {
    if (!authService) return null
    try { return (await authService.getSession())?.user?.id ?? null }
    catch (e) {
      const { isNetwork, cause } = (e ?? {}) as { isNetwork?: boolean; cause?: { name?: string } }
      // A saved sign-in whose token could not be renewed for lack of a network is still a sign-in. A refused token is not.
      if (isNetwork || cause?.name === 'AuthRetryableFetchError') throw e
      return null
    }
  },
  lockState: () => security!.getState(),
  isNotInstalled,
  isSessionEnded,
  storage: createChunkedStorage(SecureStore),
  placed: async () => (await getWidgetInfo(WIDGET_NAME).catch(() => [])).length > 0,
  draw: (state) => requestWidgetUpdate({ widgetName: WIDGET_NAME, renderWidget: (info) => renderToday(state, info) }),
  changed: (tables) => { for (const t of tables) store.invalidate(t) },
})
