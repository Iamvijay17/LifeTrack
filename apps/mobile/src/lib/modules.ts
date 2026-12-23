import type { ComponentProps } from 'react'
import type { Ionicons } from '@expo/vector-icons'

export type IconName = ComponentProps<typeof Ionicons>['name']
/** What the More list shows: search first, then the product areas (same set as the web app's navigation). */
export const MODULES: { slug: string; title: string; icon: IconName; href: string }[] = [
  { slug: 'search', title: 'Search', icon: 'search-outline', href: '/module/search' },
  { slug: 'planner', title: 'Daily Planner & Tasks', icon: 'calendar-outline', href: '/planner' },
  { slug: 'calendar', title: 'Calendar', icon: 'calendar-number-outline', href: '/module/calendar' },
  { slug: 'learning', title: 'Career & Learning', icon: 'school-outline', href: '/module/learning' },
  { slug: 'jobs', title: 'Job Switch Tracker', icon: 'briefcase-outline', href: '/module/jobs' },
  { slug: 'fitness', title: 'Fitness', icon: 'barbell-outline', href: '/module/fitness' },
  { slug: 'health', title: 'Sleep & Health', icon: 'heart-outline', href: '/module/health' },
  { slug: 'nutrition', title: 'Food & Nutrition', icon: 'nutrition-outline', href: '/module/nutrition' },
  { slug: 'finance', title: 'Finance', icon: 'wallet-outline', href: '/finance' },
  { slug: 'habits', title: 'Habits', icon: 'repeat-outline', href: '/habits' },
  { slug: 'focus', title: 'Focus Timer', icon: 'timer-outline', href: '/module/focus' },
  { slug: 'time', title: 'Time Audit', icon: 'time-outline', href: '/module/time' },
  { slug: 'notes', title: 'Notes & Journal', icon: 'create-outline', href: '/module/notes' },
  { slug: 'goals', title: 'Goals & Milestones', icon: 'flag-outline', href: '/module/goals' },
  { slug: 'then-now', title: 'Then vs Now', icon: 'git-compare-outline', href: '/module/then-now' },
  { slug: 'analytics', title: 'Analytics', icon: 'stats-chart-outline', href: '/module/analytics' },
  { slug: 'routines', title: 'Routines (automation)', icon: 'repeat-outline', href: '/module/routines' },
  { slug: 'notifications', title: 'Notifications & Reminders', icon: 'notifications-outline', href: '/module/notifications' },
]
