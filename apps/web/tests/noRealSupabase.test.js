/* global __BACKEND__ */
import { describe, expect, it } from 'vitest'

describe('tests never reach a real Supabase project', () => {
  it('sees no Supabase credentials, whatever apps/web/.env holds', () => {
    expect(import.meta.env.VITE_SUPABASE_URL).toBeFalsy()
    expect(import.meta.env.VITE_SUPABASE_ANON_KEY).toBeFalsy()
    expect(__BACKEND__).toBe('local')
  })
})
