import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  Download,
  Dumbbell,
  Flag,
  Gift,
  Heart,
  Info,
  Rocket,
  Sparkles,
  Target,
  UserRound,
  Wallet,
  Wrench,
  Clock,
} from 'lucide-react'

/** The icon names a banner may use (@lifetrack/core/banners BANNER_ICONS) and the icon each is drawn with. */
export const ICONS = {
  info: Info,
  user: UserRound,
  wallet: Wallet,
  dumbbell: Dumbbell,
  target: Target,
  clock: Clock,
  bell: Bell,
  sparkles: Sparkles,
  gift: Gift,
  rocket: Rocket,
  alert: AlertTriangle,
  check: CheckCircle2,
  wrench: Wrench,
  download: Download,
  calendar: CalendarClock,
  flag: Flag,
  heart: Heart,
}
export const BannerIcon = ({ name, className }) => {
  const Icon = ICONS[name] ?? Info
  return <Icon className={className} aria-hidden />
}

/** How each severity looks. Colours come from the app's own tokens, so both themes and every accent follow. */
export const TONE = {
  info: { box: 'border-mod/30 bg-mod/10', tile: 'bg-mod/15 text-mod-text', ring: 'focus-visible:ring-mod' },
  promo: {
    box: 'border-mod/30 bg-gradient-to-r from-mod/15 via-mod/5 to-transparent',
    tile: 'bg-mod/20 text-mod-text',
    ring: 'focus-visible:ring-mod',
  },
  success: { box: 'border-success/30 bg-success/10', tile: 'bg-success/15 text-success', ring: 'focus-visible:ring-success' },
  warning: { box: 'border-warning/35 bg-warning/10', tile: 'bg-warning/15 text-warning', ring: 'focus-visible:ring-warning' },
  critical: { box: 'border-danger/40 bg-danger/10', tile: 'bg-danger/15 text-danger', ring: 'focus-visible:ring-danger' },
}

/** Small built-in pictures. Drawn here, never fetched, so no announcement can pull in an image from another site. */
const SHAPES = {
  rocket: (
    <path d="M32 6c8 6 12 16 10 28l-6 6H28l-6-6C20 22 24 12 32 6Zm0 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM22 38l-8 8 10-2M42 38l8 8-10-2M32 44v10" />
  ),
  trophy: <path d="M20 10h24v14a12 12 0 0 1-24 0V10Zm0 4H10c0 8 4 12 10 12m24-12h10c0 8-4 12-10 12M32 36v10m-10 8h20m-16 0v-8h12v8" />,
  gift: <path d="M10 26h44v8H10Zm4 8h36v20H14Zm18-8v28M32 26c-6-2-12-6-8-12s10 2 8 12Zm0 0c6-2 12-6 8-12s-10 2-8 12Z" />,
  chart: <path d="M10 52V12m0 40h44M18 44V32m10 12V22m10 22V28m10 16V16" />,
  shield: <path d="M32 8 14 15v14c0 12 8 22 18 27 10-5 18-15 18-27V15L32 8Zm-7 24 5 5 10-10" />,
  sparkle: (
    <path d="M32 8c2 12 6 16 18 18-12 2-16 6-18 18-2-12-6-16-18-18 12-2 16-6 18-18Zm18 28c1 5 3 7 8 8-5 1-7 3-8 8-1-5-3-7-8-8 5-1 7-3 8-8Z" />
  ),
}
export const Illustration = ({ name, className }) =>
  name && SHAPES[name] ? (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {SHAPES[name]}
    </svg>
  ) : null
