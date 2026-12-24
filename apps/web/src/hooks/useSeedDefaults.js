import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { seedDefaults } from '@/services/api'
import { useSettings } from './useSettings'

/** First sign-in on any device: create the default topics and exercises once (idempotent via unique keys). Mount once in the signed-in shell. */
export function useSeedDefaults() {
  const { row, loading, error } = useSettings()
  const seeding = useRef(false)
  useEffect(() => {
    // Settings that could not be loaded say nothing about the account. Taken for a new one, it got back the defaults the person had deleted.
    if (loading || error || seeding.current || row?.defaults_seeded) return
    seeding.current = true
    seedDefaults().catch((e) => {
      seeding.current = false
      toast.error(`Could not set up defaults: ${e.message}`)
    })
  }, [loading, error, row])
}
