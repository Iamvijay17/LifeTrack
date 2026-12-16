import { Ionicons } from '@expo/vector-icons'

type IconName = React.ComponentProps<typeof Ionicons>['name']
/** The icon names a banner may use (@lifetrack/core/banners BANNER_ICONS) and the icon each is drawn with. */
export const ICONS: Record<string, IconName> = {
  info: 'information-circle-outline', user: 'person-outline', wallet: 'wallet-outline', dumbbell: 'barbell-outline', target: 'locate-outline',
  clock: 'time-outline', bell: 'notifications-outline', sparkles: 'sparkles-outline', gift: 'gift-outline', rocket: 'rocket-outline',
  alert: 'warning-outline', check: 'checkmark-circle-outline', wrench: 'construct-outline', download: 'download-outline', calendar: 'calendar-outline',
  flag: 'flag-outline', heart: 'heart-outline',
}
export const iconFor = (name: string | undefined): IconName => ICONS[name ?? ''] ?? 'information-circle-outline'

/** The theme colour each severity wears. */
export const toneColor = (severity: string, colors: Record<string, string>) =>
  severity === 'critical' ? colors.danger : severity === 'warning' ? colors.warning : severity === 'success' ? colors.success : colors.primary
