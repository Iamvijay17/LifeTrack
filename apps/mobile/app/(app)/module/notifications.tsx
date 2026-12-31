import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { fmtDay, fmtTimeOfDay, timeStrInTz } from '@lifetrack/utils'
import { isReminderOverdue, kindLabel, repeatLabel, sortReminders } from '@lifetrack/core/reminders'
import { countUnread, isSnoozed, normalizePriority, priorityLabel } from '@lifetrack/core/notifications'
import { api } from '../../../src/data/client'
import { useOpenRecord } from '../../../src/hooks/useOpenRecord'
import { useTables } from '../../../src/hooks/useTables'
import { useToday } from '../../../src/hooks/useToday'
import { useNow } from '../../../src/hooks/useNow'
import { useAction } from '../../../src/hooks/useAction'
import { useRemove } from '../../../src/hooks/useRemove'
import { useTheme } from '../../../src/providers/ThemeProvider'
import { PushDeviceCard } from '../../../src/features/notifications/PushDeviceCard'
import { NotificationPreferences } from '../../../src/features/notifications/NotificationPreferences'
import { HistoryTab, InboxTab } from '../../../src/features/notifications/NotificationViews'
import { SnoozeSheet } from '../../../src/features/notifications/SnoozeSheet'
import { PRIORITY_TONE } from '../../../src/features/notifications/NotificationCard'
import { targetOf, type Notice } from '../../../src/features/notifications/actions'
import { useNotificationCenter } from '../../../src/features/notifications/useNotificationCenter'
import { BannerPreferencesCard } from '../../../src/features/smart/BannerPreferencesCard'
import { QuickLogCard } from '../../../src/features/quicklog/QuickLogCard'
import { ReminderForm } from '../../../src/features/reminders/ReminderForm'
import { ModuleHeader } from '../../../src/ui/ModuleHeader'
import { ActionSheet } from '../../../src/ui/Sheet'
import { confirm } from '../../../src/ui/confirm'
import { Badge, DataGate, EmptyState, SavedSwitch, Segmented, pullToRefresh } from '../../../src/ui/controls'
import { details } from '../../../src/ui/details'
import { Button, Card, Txt } from '../../../src/ui'
import type { RowOf } from '../../../src/data/rows'

const TABS = ['inbox', 'history', 'reminders', 'prefs'] as const // as in the website's links
type Tab = (typeof TABS)[number]
export default function Notifications() {
  const { colors } = useTheme()
  const router = useRouter()
  const today = useToday()
  const now = useNow(30_000) // snoozed notifications come back, and reminders turn overdue, as the clock moves
  const { tz, settings, prefs, when, actions, update, setCategory } = useNotificationCenter()
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('notifications', 'reminders')
  const [tab, setTab] = useState<Tab>('inbox')
  const asked = useLocalSearchParams<{ tab?: string }>()?.tab
  useEffect(() => { const named = TABS.find((t) => t === asked); if (named) setTab(named) }, [asked])
  const [form, setForm] = useState<{ open: boolean; reminder: RowOf<'reminders'> | null }>({ open: false, reminder: null })
  const [menu, setMenu] = useState<RowOf<'reminders'> | null>(null) // the reminder whose menu is open
  const [snoozing, setSnoozing] = useState<Notice | null>(null)
  const [delR] = useRemove('reminders')
  const [toggle] = useAction((r: RowOf<'reminders'>) => api.toggleReminder(r))
  useOpenRecord({ loading, unconfirmed, error, refetch }, { reminder: { rows: data.reminders, open: (r) => { setTab('reminders'); setMenu(r) } } })

  const unread = countUnread(data.notifications, now)
  const reminders = sortReminders(data.reminders)
  const nowTime = timeStrInTz(new Date(now), tz)
  const newReminder = () => setForm({ open: true, reminder: null })
  const open = useCallback((n: Notice) => {
    if (!isSnoozed(n, Date.now())) actions.read(n) // a snoozed one stays unread, so it is noticed when it comes back
    const target = targetOf(n)
    if (target) router.push(target as never)
  }, [actions, router])
  const view = { rows: data.notifications, now, tz, when, actions, onOpen: open, onSnooze: setSnoozing }

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView refreshControl={pullToRefresh(refreshing, refetch)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }}>
        <ModuleHeader title="Notifications" action={tab === 'reminders' ? <Button title="＋ New" onPress={newReminder} /> : undefined} />
        <Segmented value={tab} onChange={setTab} options={[{ value: 'inbox', label: unread ? `Inbox (${unread})` : 'Inbox' }, { value: 'history', label: 'History' }, { value: 'reminders', label: 'Reminders' }, { value: 'prefs', label: 'Settings' }]} />
        <DataGate loading={loading} error={error} onRetry={refetch}>
          {tab === 'inbox' ? <InboxTab {...view} onCreateReminder={() => { setTab('reminders'); newReminder() }} /> : null}
          {tab === 'history' ? <HistoryTab {...view} /> : null}

          {tab === 'reminders' ? (reminders.length === 0
            ? <EmptyState title="No reminders" description="Remind yourself about tasks, study, workouts, habits, bills — anything." action={{ label: 'New reminder', onPress: newReminder }} />
            : reminders.map((r) => {
              const priority = normalizePriority(r.priority) as keyof typeof PRIORITY_TONE
              const overdue = isReminderOverdue(r, today, nowTime)
              const facts = [kindLabel(r.kind), fmtDay(r.remind_date, 'EEE, d MMM yyyy'), fmtTimeOfDay(r.remind_time), r.repeat !== 'none' && (repeatLabel(r.repeat) ?? r.repeat).toLowerCase(), !r.active && 'done'].filter(Boolean) as string[]
              return (
                <Card key={r.id}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <SavedSwitch label={`${r.active ? 'Disable' : 'Enable'} ${r.title}`} value={r.active} onChange={() => toggle(r)} />
                    <Pressable accessibilityRole="button" accessibilityLabel={[`Options for ${r.title}`, priority !== 'normal' && `${priorityLabel(priority)} priority`, overdue && 'Overdue'].filter(Boolean).join(', ')} accessibilityValue={details(...facts)} onPress={() => setMenu(r)} style={{ flex: 1, minHeight: 44, justifyContent: 'center', opacity: r.active ? 1 : 0.6, gap: 2 }}>
                      <Text numberOfLines={1} style={{ color: colors.foreground, fontWeight: '600', fontSize: 16 }}>{r.title}</Text>
                      <Txt variant="small" muted>{facts.join(' · ')}</Txt>
                      {priority !== 'normal' || overdue ? (
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          {priority !== 'normal' ? <Badge tone={PRIORITY_TONE[priority]}>{`${priorityLabel(priority)} priority`}</Badge> : null}
                          {overdue ? <Badge tone="warning">Overdue</Badge> : null}
                        </View>
                      ) : null}
                    </Pressable>
                  </View>
                </Card>
              )
            })) : null}

          {tab === 'prefs' ? (<>
            <PushDeviceCard />
            <QuickLogCard />
            <NotificationPreferences settings={settings} prefs={prefs} tz={tz} now={now} when={when} onSettings={update} onCategory={setCategory} />
            <BannerPreferencesCard />
          </>) : null}
        </DataGate>
      </ScrollView>
      <ActionSheet visible={!!menu} title={menu?.title ?? ''} onClose={() => setMenu(null)} actions={menu ? [
        { label: 'Edit', onPress: () => setForm({ open: true, reminder: menu }) },
        { label: 'Delete', destructive: true, onPress: async () => { if (await confirm('Delete this reminder?', menu.title)) delR(menu.id) } },
      ] : []} />
      <SnoozeSheet n={snoozing} tz={tz} settings={settings} when={when} onSnooze={actions.snooze} onClose={() => setSnoozing(null)} />
      <ReminderForm visible={form.open} reminder={form.reminder} today={today} onClose={() => setForm({ open: false, reminder: null })} />
    </SafeAreaView>
  )
}
