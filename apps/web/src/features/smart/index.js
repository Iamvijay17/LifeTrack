// The reusable pieces of the smart communication system, by the names the rest of the app uses. The notification components are the app's existing
// Notification Center (one inbox, one set of actions, on the Notifications page and in the drawer), exported here so everything lives in one list.
export { GlobalBanner, BannerCarousel, BannerCard } from './GlobalBanner'
export { MissingInfoModal } from './MissingInfoModal'
export { ProfileCompletionWidget } from './ProfileCompletionWidget'
export { ContextualTooltip } from './ContextualTooltip'
export { SmartToast, showSmartToast } from './SmartToast'
export { SetupChecklist } from './SetupChecklist'
export { WhatsNewModal } from './WhatsNewModal'
export { SmartUiHost } from './SmartUiHost'
export { NotificationDrawer as NotificationCenter } from '@/features/notifications/NotificationDrawer'
export { NotificationCard as NotificationItem } from '@/features/notifications/NotificationCard'
