import { useEffect } from 'react'
import { AppState } from 'react-native'
import { db } from '../lib/supabase'
import { listTable, store } from '../data/client'
import { connection } from '../data/connection'
import { createRealtime, type RealtimeDb } from '../data/realtime'
import { MOBILE_TABLES } from '../data/realtimeTables'

/** Keeps the cache in step with other devices: Realtime events invalidate tables; reconnect/foreground re-pulls. RLS filters events. Timing rules: data/realtime.ts. */
export function RealtimeSync() {
  useEffect(() => {
    if (!db) return
    const rt = createRealtime({ db: db as unknown as RealtimeDb, store, tables: MOBILE_TABLES, missing: listTable.missing })
    if (AppState.currentState !== 'background') rt.start()
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') rt.start(); else rt.stop() }) // sockets are suspended in background
    const off = connection.subscribe(() => { if (!connection.isDown()) rt.reconnect() })
    return () => { off(); sub.remove(); rt.stop() }
  }, [])
  return null
}
