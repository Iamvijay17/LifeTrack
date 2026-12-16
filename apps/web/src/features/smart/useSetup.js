import { useMemo } from 'react'
import { completionOf } from '@lifetrack/core/setupCompletion'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useTable } from '@/hooks/store'
import { useAuth } from '@/hooks/useAuth'
import { useSettings } from '@/hooks/useSettings'
import { useBannerState } from './state'

/**
 * Where this person stands in setting up LifeTrack, from their own data: what is still missing, what they skipped, and the completion percentage.
 * `ready` is false until everything it reads has loaded (and while a read failed): until then nothing may be said, because an empty list that has
 * not arrived yet looks exactly like "nothing there", and a banner asking for something already saved would be wrong.
 * It re-computes the moment any of it changes, which is how a saved answer removes its own banner.
 */
export function useSetup() {
  const { user } = useAuth()
  const { settings, row, loading: settingsLoading, error: settingsError } = useSettings()
  const goals = useTable('goals')
  const health = useTable('health_logs')
  const state = useBannerState()
  const { closed } = useModuleLocks()
  const displayName = user?.user_metadata?.display_name ?? ''
  const snapshot = useMemo(
    () => ({ displayName, settings, goals: goals.rows, healthLogs: health.rows }),
    [displayName, settings, goals.rows, health.rows],
  )
  const completion = useMemo(() => completionOf(snapshot, state, { closed }), [snapshot, state, closed])
  const ready = !!user && !!row && !settingsLoading && !settingsError && !goals.loading && !goals.error && !health.loading && !health.error
  return { ready, snapshot, completion, state, closed }
}
