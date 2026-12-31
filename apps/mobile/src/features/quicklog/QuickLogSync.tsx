import { useContext, useEffect, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { useQuery } from '@tanstack/react-query'
import { coveredModules } from '@lifetrack/core/moduleLocks'
import { quickLogsOf } from '@lifetrack/core/quickLog'
import { waterDay } from '@lifetrack/core/nutrition'
import { DAY_MS } from '@lifetrack/core/banners'
import { plural } from '@lifetrack/utils'
import { listTable, store } from '../../data/client'
import { connection } from '../../data/connection'
import { tableKey } from '../../data/queryStore'
import { db } from '../../lib/supabase'
import { useSettings } from '../../hooks/useSettings'
import { useToday } from '../../hooks/useToday'
import { SecurityContext } from '../security/SecurityContext'
import { pushLocalBanner } from '../smart/state'
import { quickLogs } from './index'
import type { RowOf, TableName } from '../../data/rows'

/** The table's rows once the app has been asked for them (also true when the request failed), loaded only while `enabled`. */
function useRowsWhen<T extends TableName>(table: T, enabled: boolean) {
  const q = useQuery({ queryKey: tableKey(table), queryFn: () => listTable(table) as Promise<RowOf<T>[]>, enabled: enabled && !!db })
  return { rows: q.data ?? [], ready: q.isFetched }
}

/**
 * Keeps this phone's quick-log reminders in step with the list in the account, today's state and the water history, and saves the answers that still wait.
 * The buttons themselves are handled in ./task.ts, which also works with no screen open. Android only; renders nothing.
 */
export function QuickLogSync() {
  const { settings, row } = useSettings()
  const today = useToday()
  const android = Platform.OS === 'android'
  const wanted = android && !!row && quickLogsOf(settings).some((i) => i.on)
  const water = useRowsWhen('water_logs', wanted)
  const health = useRowsWhen('health_logs', wanted)
  const ready = water.ready && health.ready
  const healthLog = health.rows.find((h) => h.log_date === today) ?? null
  const waterMl: number = waterDay(water.rows, healthLog, today).total
  const covered = coveredModules(useContext(SecurityContext)?.state)
  const hideTotal = covered.includes('health') || covered.includes('nutrition') // the day's total is in both

  // Before the plan is made anew: did some never come? The person cannot see that, and only they can tell the phone to leave LifeTrack on.
  useEffect(() => {
    if (!wanted) return
    quickLogs.takeMissed().then((n) => {
      if (n > 0) pushLocalBanner({
        key: 'reminders:missed', source: 'signal', kind: 'reminder', dismiss_days: 14, title: `${plural(n, 'reminder')} did not come`,
        body: 'Your phone was off, or had stopped LifeTrack in the background to save battery.', primary: { label: 'What to do', action: { type: 'route', to: '/notifications?tab=prefs' } },
      }, { ttlMs: DAY_MS })
    }).catch(() => {})
  }, [wanted])

  const [visit, setVisit] = useState(0) // back on the screen: notifications may have been allowed in the phone's settings meanwhile

  useEffect(() => {
    if (!android || !row) return // wait until the real timezone and goal have loaded
    if (!wanted) { quickLogs.cancelAll().catch(() => {}); return }
    if (!ready) return // do not plan from an empty history
    quickLogs.sync({ user: settings, context: { waterMl, healthLog }, waterLogs: water.rows, hideTotal }).catch(() => {})
  }, [android, row, wanted, ready, settings, waterMl, healthLog, water.rows, hideTotal, today, visit])

  useEffect(() => {
    if (!android) return
    const refresh = () => { for (const t of ['water_logs', 'health_logs']) store.refetch(t).catch(() => {}) }
    // Answers that could not be logged at the time (no network, a lock) are added once the app is open and unlocked, and has a connection.
    const flush = () => { quickLogs.flushPending().then((n) => { if (n > 0) refresh() }).catch(() => {}) }
    flush()
    const state = AppState.addEventListener('change', (s) => { if (s === 'active') { flush(); setVisit((n) => n + 1) } })
    const off = connection.subscribe(() => { if (!connection.isDown()) flush() })
    return () => { state.remove(); off() }
  }, [android])

  return null
}
