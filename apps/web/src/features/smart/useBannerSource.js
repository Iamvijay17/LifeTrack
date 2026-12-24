import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { selectBanners } from '@lifetrack/core/banners'
import { announcementBanners, signalBanners } from '@lifetrack/core/bannerSources'
import { setupBanners } from '@lifetrack/core/setupCompletion'
import { baselineVersion } from '@lifetrack/core/whatsNew'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { DAY_MS } from '@lifetrack/core/banners'
import { useTable } from '@/hooks/store'
import { useAuth } from '@/hooks/useAuth'
import { useNow } from '@/hooks/useNow'
import { useOnboarding } from '@/hooks/useOnboarding'
import { useToday } from '@/hooks/useToday'
import { isDemo } from '@/services/demo'
import { APP_VERSION } from '@/lib/version'
import { useAnnouncements } from './announcements'
import { accountAgeMs, bannerActions, bannerStore, publishFeed, useLocalBanners } from './state'
import { useSetup } from './useSetup'

/**
 * Gathers every proposal for the banner slot (missing information, announcements, deadlines and warnings from the person's data, one-off messages),
 * lets the engine choose, and publishes the choice for GlobalBanner. Mounted once, a moment after the app opens, so it never competes with the page
 * the person asked for. Re-evaluates every 30 seconds, so a banner whose end time arrives disappears without a reload.
 */
export function useBannerSource() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const setup = useSetup()
  const onboarding = useOnboarding()
  const announcements = useAnnouncements()
  const locals = useLocalBanners()
  const today = useToday()
  const nowMs = useNow(30_000)
  const tasks = useTable('tasks')
  const goals = useTable('goals')
  const milestones = useTable('milestones')
  const sessions = useTable('study_sessions')
  const notifications = useTable('notifications')
  const { state, closed, completion, ready } = setup
  const age = accountAgeMs(user, nowMs)
  const onboardingDone = onboarding.status === 'done' || onboarding.status === 'existing'

  const result = useMemo(() => {
    if (!user || isDemo()) return { visible: [], hidden: [] }
    const open = (table, t) => (tableClosed(closed, table) || t.loading || t.error ? [] : t.rows)
    const signalsReady = !tasks.loading && !goals.loading && !notifications.loading
    const progress = (t) => (t.loading || t.error ? null : t.rows) // null = not known, so goals are not judged on it
    const candidates = [
      ...(ready ? setupBanners(completion, { onboardingStatus: onboarding.status, accountAgeMs: age }) : []),
      ...announcementBanners(announcements, {
        platform: 'web',
        accountAgeMs: age,
        appVersion: APP_VERSION,
        userId: user.id,
        onboardingDone,
      }),
      ...(signalsReady
        ? signalBanners(
            {
              tasks: open('tasks', tasks),
              goals: open('goals', goals),
              milestones: progress(milestones),
              sessions: progress(sessions),
              notifications: open('notifications', notifications),
            },
            { today, nowMs, recovery: '/recovery', bell: true },
          )
        : []),
      ...locals,
    ]
    return selectBanners(candidates, { nowMs, state, path: pathname, session: bannerStore.session() })
  }, [
    user,
    ready,
    completion,
    onboarding.status,
    age,
    announcements,
    onboardingDone,
    tasks,
    goals,
    milestones,
    sessions,
    notifications,
    closed,
    today,
    nowMs,
    locals,
    state,
    pathname,
  ])

  useEffect(() => {
    publishFeed(result)
  }, [result])
  useEffect(() => () => publishFeed({ visible: [], hidden: [] }), [])

  // A brand-new account has not missed anything yet: record the current version as already read, so its first release notes are the next update's.
  useEffect(() => {
    if (user && state.whatsnew === '' && age < DAY_MS && onboarding.status !== undefined) {
      const v = baselineVersion(APP_VERSION)
      if (v) bannerActions.releaseSeen(v)
    }
  }, [user, state.whatsnew, age, onboarding.status])
  return result
}
