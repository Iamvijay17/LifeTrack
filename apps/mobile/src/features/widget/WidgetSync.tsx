import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { queryClient } from '../../data/client'
import { tableKey, type Row } from '../../data/queryStore'
import { useAuth } from '../../providers/AuthProvider'
import { useSecurity } from '../security/SecurityProvider'
import { widget } from './index'
import { WIDGET_TABLES } from './snapshot'

const TABLES = new Set<unknown>(WIDGET_TABLES)
/** Changes are gathered for a moment: opening the app loads ten tables, and one tap can write to two. */
export const SETTLE_MS = 1500

/** The rows the open app already holds, unless it knows they are out of date. */
const peek = (table: string): Row[] | undefined => {
  const s = queryClient.getQueryState<Row[]>(tableKey(table))
  return s?.data && !s.isInvalidated ? s.data : undefined
}
const loading = () => WIDGET_TABLES.some((t) => queryClient.getQueryState(tableKey(t))?.fetchStatus === 'fetching')

/**
 * Keeps the home screen widget in step with the open app: redraws it when a table it shows changes, and blanks it on sign-out or when an app or module
 * lock is switched on. It sits beside the Gate, not inside the app, because it must also work when the app itself is not mounted. Renders nothing.
 */
export function WidgetSync() {
  const { session, loading: starting } = useAuth()
  const sec = useSecurity()
  const userId = session?.user?.id ?? null
  const mode = Platform.OS !== 'android' || starting ? null
    : !userId ? 'signed-out'
      : sec.enabled || sec.locked ? 'locked'
        : sec.status === 'ready' || sec.status === 'unsupported' ? 'live' : null // not known yet, or the server cannot be asked: leave it as it is

  useEffect(() => {
    if (!mode) return
    if (mode !== 'live') { widget.hide(mode).catch(() => {}); return }
    let timer: ReturnType<typeof setTimeout> | null = null
    const run = () => { timer = null; widget.refresh({ force: true, peek }).catch(() => {}) }
    const settle = () => { if (loading()) later(); else run() }
    const later = () => { if (timer) clearTimeout(timer); timer = setTimeout(settle, SETTLE_MS) }
    later() // the app was just opened or unlocked
    const off = queryClient.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'success' && e.query.queryKey[0] === 'table' && TABLES.has(e.query.queryKey[1])) later()
    })
    // Going to the home screen is when the widget is looked at: do not wait.
    const app = AppState.addEventListener('change', (s) => { if (s === 'background' && timer) { clearTimeout(timer); run() } })
    return () => { if (timer) clearTimeout(timer); off(); app.remove() }
  }, [mode, userId])
  return null
}
