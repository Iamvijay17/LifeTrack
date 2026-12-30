import { useEffect, useMemo } from 'react'
import Constants from 'expo-constants'
import { usePathname } from 'expo-router'
import { DAY_MS, selectBanners } from '@lifetrack/core/banners'
import { announcementBanners, signalBanners } from '@lifetrack/core/bannerSources'
import { setupBanners } from '@lifetrack/core/setupCompletion'
import { baselineVersion } from '@lifetrack/core/whatsNew'
import { useTable } from '../../data/useTable'
import { useNow } from '../../hooks/useNow'
import { useToday } from '../../hooks/useToday'
import { useAuth } from '../../providers/AuthProvider'
import { useAnnouncements } from './announcements'
import { accountAgeMs, bannerActions, bannerStore, publishFeed, useLocalBanners, type Feed } from './state'
import { useSetup } from './useSetup'
import type { Banner } from './types'

interface Read<T> { loading: boolean; error: Error | null; rows: T[] }
export const appVersion = () => String(Constants.expoConfig?.version ?? '')

/**
 * Gathers every proposal for the banner slot (missing information, announcements, deadlines and warnings from the person's data, one-off messages),
 * lets the engine choose, and publishes the choice for the BannerSlot on each tab. Mounted once, a moment after the app opens. Re-evaluates every 30
 * seconds, so a banner whose end time arrives disappears without a restart.
 */
export function useBannerSource() {
  const { session } = useAuth()
  const user = session?.user
  const setup = useSetup()
  const announcements = useAnnouncements()
  const locals = useLocalBanners()
  const today = useToday()
  const nowMs = useNow(30_000)
  const path = usePathname() // what a tab shows by itself is not said again above it
  const tasks = useTable('tasks')
  const goals = useTable('goals')
  const milestones = useTable('milestones')
  const sessions = useTable('study_sessions')
  const notifications = useTable('notifications')
  const { state, completion, ready } = setup
  const age = accountAgeMs(user, nowMs)
  const version = appVersion()

  const result = useMemo((): Feed => {
    if (!user) return { visible: [], hidden: [] }
    const rowsOf = <T,>(t: Read<T>) => (t.loading || t.error ? [] : t.rows)
    const signalsReady = !tasks.loading && !goals.loading && !notifications.loading
    const progress = <T,>(t: Read<T>) => (t.loading || t.error ? null : t.rows) // null = not known
    const candidates = [
      // The phone has no guided onboarding, so setup banners follow the account's age alone.
      ...(ready ? setupBanners(completion, { onboardingStatus: 'done', accountAgeMs: age }) : []),
      ...announcementBanners(announcements, { platform: 'mobile', accountAgeMs: age, appVersion: version, userId: user.id, onboardingDone: true }),
      ...(signalsReady
        ? signalBanners({ tasks: rowsOf(tasks), goals: rowsOf(goals), milestones: progress(milestones), sessions: progress(sessions), notifications: rowsOf(notifications) }, { today, nowMs })
        : []),
      ...locals,
    ]
    const chosen = selectBanners(candidates, { nowMs, state, path, session: bannerStore.session() })
    return { visible: chosen.visible as Banner[], hidden: chosen.hidden } // the buttons have been checked: normalizeAction lets only the known ones through
  }, [user, ready, completion, age, announcements, version, tasks, goals, milestones, sessions, notifications, today, nowMs, locals, state, path])

  useEffect(() => { publishFeed(result) }, [result])
  useEffect(() => () => publishFeed({ visible: [], hidden: [] }), [])

  // A brand-new account has not missed anything yet: record the current version as already read, so its first release notes are the next update's.
  useEffect(() => {
    if (user && state.whatsnew === '' && age < DAY_MS) {
      const v = baselineVersion(version)
      if (v) bannerActions.releaseSeen(v)
    }
  }, [user, state.whatsnew, age, version])
  return result
}
