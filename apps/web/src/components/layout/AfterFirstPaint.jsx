import { ErrorBoundary } from '@/components/shared/ErrorBoundary'
import { SyncCenter } from '@/components/sync/SyncCenter'
import '@/features/command/PaletteResults' // comes along, so that it is here before the first Ctrl+K (see CommandCenter.jsx)
import { useReminderRunner } from '@/features/notifications/useReminderRunner'
import { useNotificationDelivery } from '@/features/notifications/useNotificationDelivery'
import { useSmartNotifications } from '@/features/notifications/useSmartNotifications'
import { NotificationDrawer } from '@/features/notifications/NotificationDrawer'
import { useRecurringRunner } from '@/features/finance/useRecurringRunner'
import { useCalendarAlerts } from '@/features/calendar/useCalendarAlerts'
import { useAutomationRunner } from '@/features/automation/useAutomation'
import { useCompanionShortcut } from '@/features/companion/useCompanionShortcut'
import { OnboardingFlow } from '@/features/onboarding/OnboardingFlow'
import { SmartUiHost } from '@/features/smart/SmartUiHost'
import { Tours } from '@/features/tour/Tours'
import { useSeedDefaults } from '@/hooks/useSeedDefaults'
import { useUnfinishedRestore } from '@/features/export/useUnfinishedRestore'

/**
 * The background jobs that run while the app is open. They read the data tables (tasks, reminders, notifications…), so each lives in a component of its
 * own: a change to one of those tables re-renders this, not the sidebar, header and navigation around every page.
 */
const RUNNERS = [
  useReminderRunner,
  useSmartNotifications,
  useNotificationDelivery,
  useRecurringRunner,
  useCalendarAlerts,
  useAutomationRunner,
  useCompanionShortcut,
  useUnfinishedRestore,
].map(
  (useJob) =>
    function Runner() {
      useJob()
      return null
    },
)

/**
 * The part of the signed-in shell that can wait: it starts a moment after the page is on screen, in a file of its own (see useAfterFirstPaint). On a slow
 * phone the page would otherwise wait for all the rules behind reminders, automations and notifications. The drawer is here and not at the bell: a tap on
 * the bell before this has arrived is remembered (drawerState), and the drawer opens as soon as it is here. The same goes for the sync window
 * (syncCenterState) and the guided tours (tour/start). Each part is on its own: one that breaks does not take the others, or the page, with it.
 */
export function AfterFirstPaint() {
  useSeedDefaults()
  return [...RUNNERS, NotificationDrawer, SyncCenter, OnboardingFlow, Tours, SmartUiHost].map((Part, i) => (
    <ErrorBoundary key={i} variant="beside">
      <Part />
    </ErrorBoundary>
  ))
}
