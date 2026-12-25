import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import { useQuery } from '@tanstack/react-query'
import { quickLogsOf } from '@lifetrack/core/quickLog'
import { waterDay } from '@lifetrack/core/nutrition'
import { listTable, store } from '../../data/client'
import { connection } from '../../data/connection'
import { tableKey, type Row } from '../../data/queryStore'
import { db } from '../../lib/supabase'
import { useSettings } from '../../hooks/useSettings'
import { useToday } from '../../hooks/useToday'
import { quickLogs } from './index'

/** The table's rows once the app has been asked for them (also true when the request failed), loaded only while `enabled`. */
function useRowsWhen(table: string, enabled: boolean) {
  const q = useQuery({ queryKey: tableKey(table), queryFn: () => listTable(table) as Promise<Row[]>, enabled: enabled && !!db })
  return { rows: (q.data ?? []) as any[], ready: q.isFetched }
}

/**
 * Keeps this phone's quick-log reminders in step with the list in the account, today's state and the water history, and handles a button tapped
 * while the app is open. A button tapped while the app is closed is handled by the background task in ./task.ts. Android only; renders nothing.
 */
export function QuickLogSync() {
  const { settings, row } = useSettings()
  const today = useToday()
  const android = Platform.OS === 'android'
  const wanted = android && !!row && quickLogsOf(settings).some((i: any) => i.on)
  const water = useRowsWhen('water_logs', wanted)
  const health = useRowsWhen('health_logs', wanted)
  const ready = water.ready && health.ready
  const healthLog = health.rows.find((h: any) => h.log_date === today) ?? null
  const waterMl: number = waterDay(water.rows, healthLog, today).total

  useEffect(() => {
    if (!android || !row) return // wait until the real timezone and goal have loaded
    if (!wanted) { quickLogs.cancelAll().catch(() => {}); return }
    if (!ready) return // do not plan from an empty history
    quickLogs.sync({ user: settings, context: { waterMl, healthLog }, waterLogs: water.rows }).catch(() => {})
  }, [android, row, wanted, ready, settings, waterMl, healthLog, water.rows, today])

  useEffect(() => {
    if (!android) return
    const refresh = () => { for (const t of ['water_logs', 'health_logs']) store.refetch(t).catch(() => {}) }
    // A button tapped while the app is open. (When it is in the background the task handles it, so only act while it is the active app.)
    const tap = Notifications.addNotificationResponseReceivedListener((r) => {
      if (AppState.currentState !== 'active') return
      quickLogs.handleResponse(r).then((res) => { if (res === 'logged') refresh() }).catch(() => {})
    })
    // Answers that could not be logged at the time (no network, a lock) are added once the app is open and unlocked, and has a connection.
    const flush = () => { quickLogs.flushPending().then((n) => { if (n > 0) refresh() }).catch(() => {}) }
    flush()
    const state = AppState.addEventListener('change', (s) => { if (s === 'active') flush() })
    const off = connection.subscribe(() => { if (!connection.isDown()) flush() })
    return () => { tap.remove(); state.remove(); off() }
  }, [android])

  return null
}
