// The real, device-backed quick-log reminders (Expo modules injected into the testable service in ./quickLogService.ts).
import * as Notifications from 'expo-notifications'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Platform } from 'react-native'
import { QUICK_CHANNEL } from '@lifetrack/core/quickLog'
import { storedSession, supabase } from '../../lib/supabase'
import { createQuickLogs } from './quickLogService'

/** Quiet channel for the short "Logged 250 ml" message that replaces a reminder. */
export const QUICK_LOGGED_CHANNEL = 'quick-log-done'

let channels: Promise<unknown> | null = null
/** Android needs the channels before it can show anything. Safe to call often (once per process). */
export function ensureQuickLogChannels() {
  if (Platform.OS !== 'android') return Promise.resolve()
  channels ??= Promise.all([
    Notifications.setNotificationChannelAsync(QUICK_CHANNEL, { name: 'Quick-log reminders', description: 'Questions with buttons, such as how much water you drank', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 200, 150, 200], lightColor: '#8B5CF6' }),
    Notifications.setNotificationChannelAsync(QUICK_LOGGED_CHANNEL, { name: 'Quick-log confirmations', description: 'Confirms what you logged from a reminder', importance: Notifications.AndroidImportance.LOW, showBadge: false }),
  ]).catch((e) => { channels = null; throw e })
  return channels
}

const fail = (e: unknown) => ({ data: null, error: { message: String((e as Error)?.message ?? e) } })
const shape = <T,>(r: { data: T; status?: number; error: { message: string; code?: string } | null }) => ({ data: r.data, error: r.error ? { message: r.error.message, code: r.error.code, status: r.status } : null })

export const quickLogs = createQuickLogs({
  schedule: async (c, atMs, id) => {
    await ensureQuickLogChannels()
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title: c.title, body: c.body, data: c.data ?? {}, categoryIdentifier: c.categoryIdentifier },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: atMs, channelId: QUICK_CHANNEL },
    })
  },
  present: async (c, id) => {
    await ensureQuickLogChannels()
    await Notifications.scheduleNotificationAsync({ identifier: id, content: { title: c.title, body: c.body, data: c.data ?? {} }, trigger: { channelId: QUICK_LOGGED_CHANNEL } })
  },
  cancel: async (ids) => { await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {}))) },
  scheduled: async () => (await Notifications.getAllScheduledNotificationsAsync()).map((n) => n.identifier),
  dismiss: (id) => Notifications.dismissNotificationAsync(id),
  defineCategory: async (id, actions) => { await Notifications.setNotificationCategoryAsync(id, actions) },
  storage: AsyncStorage,
  // Not the library's word: without a connection it takes 25 seconds to renew a sign-in that has run out, and then says that nobody is signed in.
  userId: async () => (await storedSession?.read())?.user.id ?? null,
  rpc: async (fn, args) => { if (!supabase) return fail('not configured'); return shape(await supabase.rpc(fn, args)) },
  upsert: async (table, row, onConflict) => { if (!supabase) return fail('not configured'); return shape(await supabase.from(table).upsert(row, { onConflict })) },
  drinks: async (date) => { if (!supabase) return fail('not configured'); return shape(await supabase.from('water_logs').select('id, log_time, amount_ml').eq('log_date', date)) },
  canNotify: async () => (await Notifications.getPermissionsAsync()).granted,
})

/** Ask for the notification permission when the person switches a reminder on (never at startup). */
export async function ensureNotificationPermission(): Promise<'granted' | 'blocked' | 'denied'> {
  let p = await Notifications.getPermissionsAsync()
  if (p.granted) return 'granted'
  if (p.status === 'denied' && !p.canAskAgain) return 'blocked'
  p = await Notifications.requestPermissionsAsync()
  return p.granted ? 'granted' : p.canAskAgain ? 'denied' : 'blocked'
}
