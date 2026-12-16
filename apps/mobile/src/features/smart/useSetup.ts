import { useMemo } from 'react'
import { completionOf } from '@lifetrack/core/setupCompletion'
import { useTable } from '../../data/useTable'
import { useSettings } from '../../hooks/useSettings'
import { useAuth } from '../../providers/AuthProvider'
import { useBannerState } from './state'

/**
 * Where this person stands in setting up LifeTrack, from their own data: what is still missing, what they skipped and the completion percentage.
 * `ready` is false until everything it reads has loaded (and while a read failed): an empty list that has not arrived yet looks exactly like "nothing
 * there", and a banner asking for something already saved would be wrong. It re-computes the moment any of it changes, which is how a saved answer
 * removes its own banner.
 */
export function useSetup() {
  const { session } = useAuth()
  const user = session?.user
  const { settings, row, loading: settingsLoading, error: settingsError } = useSettings()
  const goals = useTable<any>('goals')
  const health = useTable<any>('health_logs')
  const state = useBannerState()
  const displayName = (user?.user_metadata?.display_name as string | undefined) ?? ''
  const snapshot = useMemo(() => ({ displayName, settings, goals: goals.rows, healthLogs: health.rows }), [displayName, settings, goals.rows, health.rows])
  const closed = useMemo(() => [], [])
  const completion = useMemo(() => completionOf(snapshot, state, { closed }), [snapshot, state, closed])
  const ready = !!user && !!row && !settingsLoading && !settingsError && !goals.loading && !goals.error && !health.loading && !health.error
  return { ready, snapshot, completion, state, closed }
}
