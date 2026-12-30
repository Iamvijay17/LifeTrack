import { supabase } from '@/lib/supabase'
import { isDemo } from './demo'

/** The platform features (audit history, API keys, flags, health) need a Supabase project and a real account: not the in-browser dev backend, not demo mode. */
export const platformAvailable = () => Boolean(supabase) && !isDemo()
